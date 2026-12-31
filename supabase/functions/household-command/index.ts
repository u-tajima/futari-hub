// Supabase Edge Function: household-command
// アプリ内「AI操作」用の疎結合コマンド窓口。
// 高速正規表現（0円）→ Gemini (既定 gemini-3.5-flash-lite 無料枠) → _shared/householdDomain.ts の共通ドメイン層で実行する。

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';
import {
  buildHelpMessage,
  executeDomainActions,
  jstDateKey,
  parseFastRegex,
  parseWithGemini,
  type HouseholdActor,
} from '../_shared/householdDomain.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const geminiApiKey = (Deno.env.get('GEMINI_API_KEY') ?? '').trim();
    const geminiModel = (Deno.env.get('GEMINI_MODEL') ?? 'gemini-3.5-flash-lite').trim();

    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const adminClient = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: authData } = await userClient.auth.getUser();
    if (!authData.user) {
      return new Response(JSON.stringify({ ok: false, error: 'Invalid session' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: appUser } = await adminClient
      .from('users')
      .select('id, household_id, display_name, party_role')
      .eq('auth_uid', authData.user.id)
      .single();

    if (!appUser?.household_id) {
      return new Response(JSON.stringify({ ok: false, error: 'Household not configured' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { text: rawText } = (await req.json()) as { text?: string };
    const text = (rawText ?? '').trim();
    if (!text) {
      return new Response(JSON.stringify({ ok: true, matched: false }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const actor: HouseholdActor = {
      householdId: appUser.household_id,
      userId: appUser.id,
      displayName: appUser.display_name || 'メンバー',
      partyRole: appUser.party_role === 'wife' ? 'wife' : 'husband',
      source: 'app',
    };

    const today = jstDateKey(0);
    const fast = parseFastRegex(text, actor.partyRole, today);

    let replyText: string | null = null;
    let actionSummary: string | null = null;
    let mutatedSections: string[] = [];
    let usedAi = false;

    if (fast === 'help') {
      replyText = buildHelpMessage();
    } else {
      let actions = fast;
      if (actions.length === 0) {
        actions = await parseWithGemini(text, actor.partyRole, geminiApiKey, geminiModel);
        if (actions.length > 0) usedAi = true;
      }
      if (actions.length > 0) {
        const res = await executeDomainActions(adminClient, actor, actions, { rawText: text });
        replyText = res.replyParts.length > 0 ? res.replyParts.join('\n') : null;
        actionSummary = res.summaries.length > 0 ? res.summaries.join(' / ') : null;
        mutatedSections = res.mutatedSections;
      }
    }

    return new Response(
      JSON.stringify({
        ok: true,
        matched: Boolean(replyText),
        usedAi,
        model: usedAi ? geminiModel : 'regex',
        replyText,
        actionSummary,
        mutatedSections,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Unknown error' }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
