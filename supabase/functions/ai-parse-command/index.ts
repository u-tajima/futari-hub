// Supabase Edge Function: ai-parse-command
// 自由文のチャットメッセージを最安モデル (gemini-3.5-flash-lite) で指定コマンドJSON配列に変換する。
//
// 必要な環境変数 (Supabase Secrets):
// - GEMINI_API_KEY
// - GEMINI_MODEL (任意・既定 gemini-3.5-flash-lite)

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const COMMAND_SCHEMA = {
  type: 'object',
  properties: {
    actions: {
      type: 'array',
      description:
        'アプリで実行する操作のリスト。ただの雑談・挨拶・相槌で操作意図がない場合は空配列 [] を返す。',
      items: {
        type: 'object',
        properties: {
          type: {
            type: 'string',
            enum: ['buy', 'bought', 'dinner', 'return_time', 'expense', 'event', 'query'],
          },
          items: {
            type: 'array',
            items: { type: 'string' },
            description: 'type=buy のとき追加する買い物アイテム名リスト',
          },
          keyword: {
            type: 'string',
            description: 'type=bought のとき購入済みにする商品名キーワード',
          },
          needed: {
            type: 'boolean',
            description: 'type=dinner のとき夕飯がいるなら true、不要なら false',
          },
          time: {
            type: 'string',
            description: 'type=return_time のとき帰宅予定の短い表現（例: 19:30, 21時頃, 在宅）',
          },
          payer: {
            type: 'string',
            enum: ['husband', 'wife', 'house'],
            description: 'type=expense の立替元（払った人/口座）',
          },
          bearer: {
            type: 'string',
            enum: ['husband', 'wife', 'house'],
            description: 'type=expense の立替先（本来負担すべき人/口座。指定がなければ house）',
          },
          amount: {
            type: 'integer',
            description: 'type=expense の金額（円・正の整数）',
          },
          merchant: {
            type: 'string',
            description: 'type=expense の店名・用途',
          },
          category: {
            type: 'string',
            enum: ['食費', '日用品', '外食', '光熱費', '交通', '住居・家具', '未分類'],
          },
          date: {
            type: 'string',
            description: 'type=event の日付 YYYY-MM-DD',
          },
          start_time: {
            type: 'string',
            description: 'type=event の開始時刻 HH:MM（終日なら空文字）',
          },
          title: {
            type: 'string',
            description: 'type=event の予定タイトル',
          },
          owner: {
            type: 'string',
            enum: ['me', 'partner', 'both'],
            description: 'type=event の所有者',
          },
          target: {
            type: 'string',
            enum: ['today', 'shopping', 'settlement'],
            description: 'type=query の照会対象',
          },
        },
        required: ['type'],
      },
    },
  },
  required: ['actions'],
};

function buildSystemInstruction(todayJst: string, weekdayJa: string, senderRole: string): string {
  return [
    'あなたは夫婦向け情報共有アプリのコマンド変換器です。自然文をアプリ操作JSONに変換します。',
    `基準日(JST): ${todayJst} (${weekdayJa}曜日)`,
    `発言者の役割: ${senderRole} (husband=夫, wife=妻)`,
    '変換ルール:',
    '- 1メッセージに複数指示があれば actions にすべて入れる（例: 夕飯いらない＋21時帰り＋牛乳買って → dinner, return_time, buy の3件）。',
    '- 買い物依頼・メモ → type="buy", items=[...]',
    '- 買い終わった報告 → type="bought", keyword="..."',
    '- 今日の夕飯要否 → type="dinner", needed=true/false',
    '- 帰宅時間連絡 → type="return_time", time="..."',
    '- 支出・立替報告 → type="expense", payer(指定なければ発言者), bearer(指定なければ"house"), amount(円), merchant, category',
    '- 予定登録 → type="event", date("YYYY-MM-DD"), start_time("HH:MM"または""), title, owner(指定なければ"both")',
    '- 確認質問（今日の予定は？/何買うんだっけ？/精算いくら？）→ type="query", target="today"|"shopping"|"settlement"',
    '- 挨拶・感謝・雑談・返事など明確なアプリ操作意図がない場合は必ず {"actions": []} を返す。推測で過剰変換しない。',
  ].join('\n');
}

function extractTextFromInteraction(data: Record<string, unknown>): string {
  const steps = data.steps as Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }> | undefined;
  if (Array.isArray(steps)) {
    const texts: string[] = [];
    for (let i = steps.length - 1; i >= 0; i--) {
      const s = steps[i];
      if (s?.type === 'model_output' && Array.isArray(s.content)) {
        for (const c of s.content) {
          if (c?.type === 'text' && typeof c.text === 'string') texts.push(c.text);
        }
        if (texts.length > 0) return texts.join('');
      }
    }
  }
  const outputs = data.outputs as Array<{ type?: string; text?: string }> | undefined;
  if (Array.isArray(outputs)) {
    for (let i = outputs.length - 1; i >= 0; i--) {
      if (outputs[i]?.text) return outputs[i].text as string;
    }
  }
  return '{"actions":[]}';
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  const apiKey = (Deno.env.get('GEMINI_API_KEY') ?? '').trim();
  const model = (Deno.env.get('GEMINI_MODEL') ?? 'gemini-3.5-flash-lite').trim();

  if (req.method === 'GET') {
    return new Response(JSON.stringify({ ok: true, configured: apiKey.length > 0, model }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    if (!apiKey) {
      return new Response(
        JSON.stringify({ ok: false, actions: [], error: 'GEMINI_API_KEY is not configured' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }

    const { text, senderRole = 'husband' } = (await req.json()) as {
      text?: string;
      senderRole?: 'husband' | 'wife';
    };

    if (!text?.trim() || text.trim().length > 300) {
      return new Response(JSON.stringify({ ok: true, actions: [] }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const now = new Date();
    const todayJst = now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
    const weekdayJa = now.toLocaleDateString('ja-JP', { weekday: 'short', timeZone: 'Asia/Tokyo' });

    const res = await fetch('https://generativelanguage.googleapis.com/v1/interactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        model,
        system_instruction: buildSystemInstruction(todayJst, weekdayJa, senderRole),
        input: text.trim(),
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: COMMAND_SCHEMA,
        },
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      console.error(`[ai-parse-command] Gemini API error (${res.status}): ${errText}`);
      return new Response(JSON.stringify({ ok: false, actions: [], error: `Gemini ${res.status}` }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const data = (await res.json()) as Record<string, unknown>;
    const rawJson = extractTextFromInteraction(data);
    const parsed = JSON.parse(rawJson) as { actions?: unknown[] };

    return new Response(
      JSON.stringify({
        ok: true,
        model,
        actions: Array.isArray(parsed.actions) ? parsed.actions : [],
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  } catch (err) {
    console.error('[ai-parse-command] error:', err);
    return new Response(
      JSON.stringify({
        ok: false,
        actions: [],
        error: err instanceof Error ? err.message : 'Unknown error',
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
