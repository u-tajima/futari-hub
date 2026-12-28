// Supabase Edge Function: ai-parse-command
// 自由文のチャットメッセージを最安無料枠モデル (gemini-3.5-flash-lite) で指定コマンドJSON配列に変換する。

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
        'アプリで実行する操作リスト。単なる雑談・挨拶・相槌で操作意図がない場合は空配列 [] を返す。',
      items: {
        type: 'object',
        properties: {
          type: {
            type: 'string',
            enum: [
              'buy',
              'bought',
              'delete_shopping',
              'add_project',
              'add_routine',
              'complete_task',
              'dinner',
              'return_time',
              'expense',
              'delete_expense',
              'settle',
              'record_balance',
              'event',
              'update_event',
              'delete_event',
              'query',
              'feedback',
            ],
          },
          items: { type: 'array', items: { type: 'string' } },
          keyword: { type: 'string' },
          needed: { type: 'boolean' },
          clear: { type: 'boolean' },
          time: { type: 'string' },
          payer: { type: 'string', enum: ['husband', 'wife', 'house'] },
          bearer: { type: 'string', enum: ['husband', 'wife', 'house'] },
          amount: { type: 'integer' },
          merchant: { type: 'string' },
          category: {
            type: 'string',
            enum: ['食費', '日用品', '外食', '光熱費', '交通', '住居・家具', '未分類'],
          },
          date: { type: 'string', description: 'YYYY-MM-DD' },
          start_time: { type: 'string', description: 'HH:MM または空文字' },
          end_time: { type: 'string', description: 'HH:MM または空文字' },
          title: { type: 'string' },
          new_title: { type: 'string' },
          owner: { type: 'string', enum: ['me', 'partner', 'both'] },
          assignee: { type: 'string', enum: ['husband', 'wife', 'none'] },
          recurrence: {
            type: 'string',
            enum: ['none', 'daily', 'weekly', 'biweekly', 'monthly', 'yearly'],
          },
          subtasks: { type: 'array', items: { type: 'string' } },
          memo: { type: 'string' },
          body: { type: 'string' },
          feedback_category: { type: 'string', enum: ['feature', 'bug', 'ui'] },
          target: {
            type: 'string',
            enum: [
              'today',
              'tomorrow',
              'week',
              'shopping',
              'tasks',
              'settlement',
              'status',
              'balance',
            ],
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
    'あなたは夫婦向け情報共有アプリのコマンド変換器です。自由文をアプリ操作JSONに変換します。',
    `基準日(JST): ${todayJst} (${weekdayJa}曜日)`,
    `発言者の役割: ${senderRole} (husband=夫, wife=妻)`,
    '変換ルール:',
    '- 1メッセージに複数指示があれば actions にすべて入れる。',
    '- 買い物追加 → type="buy", items=[...]',
    '- 買い物購入済み → type="bought", items=[...] または keyword',
    '- 買い物リストから削除 → type="delete_shopping", keyword',
    '- 手続き/やることタスク追加 → type="add_project", title, date(期限YYYY-MM-DD任意), assignee("husband"|"wife"|"none"), subtasks([...]), memo',
    '- ルーティン家事追加 → type="add_routine", title, recurrence("daily"|"weekly"|"biweekly"|"monthly"), assignee, date(次回日任意)',
    '- 手続き・家事の完了 → type="complete_task", keyword',
    '- 今日の夕飯要否 → type="dinner", needed=true/false（未定に戻す場合は clear=true）',
    '- 帰宅予定 → type="return_time", time（未定に戻す場合は clear=true）',
    '- 支出・立替記録 → type="expense", payer(既定は発言者), bearer(既定は"house"), amount(円), merchant, category, date(既定は今日), memo',
    '- 直近の明細/立替取消 → type="delete_expense", keyword(店名や用途、指定なしなら空文字で最新1件)',
    '- 未精算立替の一括精算 → type="settle", memo(任意)',
    '- 共通口座残高の記録 → type="record_balance", amount(円), memo(任意)',
    '- 予定追加 → type="event", date("YYYY-MM-DD"), start_time("HH:MM"または""), end_time("HH:MM"または""), title, owner("me"|"partner"|"both"), recurrence("none"|"weekly"|"monthly"|"yearly"), memo',
    '- 予定変更 → type="update_event", keyword(元タイトル), date(変更後日付任意), start_time(任意), end_time(任意), new_title(任意)',
    '- 予定削除・キャンセル → type="delete_event", keyword(タイトル), date(任意)',
    '- 照会質問 → type="query", target="today"|"tomorrow"|"week"|"shopping"|"tasks"|"settlement"|"status"|"balance"',
    '- このアプリ自体への改修要望・機能アイデア・UI改善・不具合報告（例:「〇〇できるようにして」「△△が使いにくい」「□□直して」）→ type="feedback", title(簡潔な件名), body(要望の詳細), feedback_category("feature"|"bug"|"ui")',
    '- 単なる挨拶・感謝・雑談など操作意図がない場合は必ず {"actions": []} を返す。',
  ].join('\n');
}

function extractTextFromInteraction(data: Record<string, unknown>): string {
  const steps = data.steps as
    | Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>
    | undefined;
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

    if (!text?.trim() || text.trim().length > 400) {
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
