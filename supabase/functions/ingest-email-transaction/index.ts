// Supabase Edge Function: ingest-email-transaction
// GASから転送されたカード/銀行の速報メールを受け取り、仮計上(provisional)として登録する。
// GAS_WEBHOOK_SECRET が未設定の場合は必ず拒否 (fail-closed)。

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-webhook-secret',
};

interface EmailPayload {
  household_id: string;
  date: string; // YYYY-MM-DD
  amount: number;
  merchant_name?: string | null;
  category?: string;
  memo?: string;
  payer_type?: 'shared_account' | 'user';
  paid_by?: string | null;
  mail_message_id?: string;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const expectedSecret = (Deno.env.get('GAS_WEBHOOK_SECRET') ?? '').trim();
    if (!expectedSecret) {
      return new Response(
        JSON.stringify({ error: 'GAS_WEBHOOK_SECRET is not configured' }),
        {
          status: 503,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      );
    }

    const providedSecret = (req.headers.get('x-webhook-secret') ?? '').trim();
    if (!providedSecret || !constantTimeEqual(providedSecret, expectedSecret)) {
      return new Response(JSON.stringify({ error: 'Unauthorized webhook secret' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = (await req.json()) as EmailPayload;
    if (!body.household_id || !body.date || !body.amount || body.amount <= 0) {
      return new Response(
        JSON.stringify({ error: 'household_id, date, and positive amount are required' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        },
      );
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    const importHash = body.mail_message_id
      ? `email:${body.household_id}:${body.mail_message_id}`
      : null;

    const record = {
      household_id: body.household_id,
      date: body.date,
      amount: Math.round(body.amount),
      merchant_name: body.merchant_name?.trim() || 'Visa加盟店',
      category: body.category || '未分類',
      memo: body.memo || 'メール速報より自動取込',
      payer_party: 'house',
      bearer_party: 'house',
      payer_type: body.payer_type || 'shared_account',
      paid_by: body.paid_by ?? null,
      split_ratio_me: 50,
      is_settled: true,
      source: 'email_auto',
      status: 'provisional',
      import_hash: importHash,
    };

    const { data, error } = await supabase
      .from('transactions')
      .upsert(record, { onConflict: 'import_hash', ignoreDuplicates: true })
      .select()
      .maybeSingle();

    if (error) {
      throw error;
    }

    return new Response(JSON.stringify({ ok: true, transaction: data }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Unknown error' }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    );
  }
});
