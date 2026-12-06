export type AiProvider = 'gemini' | 'openai';
export type AiStrictness = 'light' | 'standard' | 'strict';

export interface AiSettings {
  enabled: boolean;
  provider: AiProvider;
  model: string;
  apiKey: string;
  strictness: AiStrictness;
  customInstruction: string;
}

export interface GradeItem {
  front: string;
  back: string;
}

export interface GradeResult {
  score: number;
  summary: string;
  covered: string[];
  missing: string[];
  incorrect: string[];
  advice: string;
}

const AI_SETTINGS_KEY = 'bu-recall:ai-settings:v1';

export const AI_MODEL_SUGGESTIONS: Record<AiProvider, string[]> = {
  gemini: ['gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-2.5-flash'],
  openai: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o']
};

export const AI_PROVIDER_DEFAULT_MODEL: Record<AiProvider, string> = {
  gemini: 'gemini-3.8-flash',
  openai: 'gpt-4o-mini'
};

export function defaultAiSettings(): AiSettings {
  return {
    enabled: false,
    provider: 'gemini',
    model: AI_PROVIDER_DEFAULT_MODEL.gemini,
    apiKey: '',
    strictness: 'standard',
    customInstruction: ''
  };
}

export function loadAiSettings(): AiSettings {
  try {
    const raw = localStorage.getItem(AI_SETTINGS_KEY);
    if (!raw) return defaultAiSettings();
    const parsed = JSON.parse(raw) as Partial<AiSettings>;
    return { ...defaultAiSettings(), ...parsed };
  } catch {
    return defaultAiSettings();
  }
}

export function saveAiSettings(settings: AiSettings): void {
  // API key chỉ lưu trên thiết bị này: không đồng bộ Firestore, không nằm trong backup JSON.
  localStorage.setItem(AI_SETTINGS_KEY, JSON.stringify(settings));
}

function strictnessGuide(strictness: AiStrictness): string {
  if (strictness === 'light') {
    return 'Mức chấm: NHẸ. Ưu tiên khích lệ, chỉ chỉ ra ý thiếu thật quan trọng, cho điểm rộng lượng.';
  }
  if (strictness === 'strict') {
    return 'Mức chấm: NGHIÊM. Soi từng ý trong đáp án, ý nào viết sai hoặc thiếu đều ghi rõ, trừ điểm dứt khoát.';
  }
  return 'Mức chấm: TIÊU CHUẨN. Cân bằng giữa khích lệ và chỉ ra ý thiếu/sai.';
}

export function buildGradePrompt(
  items: GradeItem[],
  text: string,
  strictness: AiStrictness,
  customInstruction = ''
): string {
  const answerKey = items
    .map((item, index) => `${index + 1}. Câu hỏi: ${item.front}\n   Đáp án đúng: ${item.back}`)
    .join('\n');
  const lines = [
    'Bạn là giáo viên chấm bài tự luận ngắn cho một học viên đang học bằng flashcard.',
    strictnessGuide(strictness),
    '',
    'DANH SÁCH THẺ VÀ ĐÁP ÁN ĐÚNG:',
    answerKey,
    '',
    'BÀI VIẾT LẠI CỦA HỌC VIÊN (viết từ trí nhớ):',
    text,
    ''
  ];
  const custom = customInstruction.trim();
  if (custom) {
    lines.push('TIÊU CHÍ CHẤM RIÊNG DO HỌC VIÊN ĐẶT (ưu tiên tuân theo khi chấm):', custom, '');
  }
  lines.push(
    'Hãy đối chiếu bài viết với đáp án và trả lời DUY NHẤT bằng một JSON hợp lệ, không thêm chữ nào ngoài JSON, theo đúng cấu trúc:',
    '{"score": 0-100, "summary": "một câu nhận xét tổng", "covered": ["ý đã viết đúng"], "missing": ["ý đáp án có mà bài viết thiếu"], "incorrect": ["ý viết sai so với đáp án, kèm giải thích đúng ngắn gọn"], "advice": "một lời khuyên ôn tập ngắn"}',
    'Mọi nội dung viết bằng tiếng Việt. Mục incorrect bắt buộc giải thích vì sao sai và ý đúng là gì. Nếu bài viết trống hoặc không liên quan, score = 0.'
  );
  return lines.join('\n');
}

export function parseGradeJson(raw: string): GradeResult | null {
  if (!raw) return null;
  let text = raw.trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) text = fence[1].trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as Partial<GradeResult>;
    const toList = (value: unknown): string[] =>
      Array.isArray(value) ? value.map((entry) => String(entry).trim()).filter(Boolean).slice(0, 12) : [];
    const scoreRaw = Number(parsed.score);
    return {
      score: Number.isFinite(scoreRaw) ? Math.min(100, Math.max(0, Math.round(scoreRaw))) : 0,
      summary: typeof parsed.summary === 'string' ? parsed.summary : '',
      covered: toList(parsed.covered),
      missing: toList(parsed.missing),
      incorrect: toList(parsed.incorrect),
      advice: typeof parsed.advice === 'string' ? parsed.advice : ''
    };
  } catch {
    return null;
  }
}

function httpErrorMessage(status: number, bodyText: string): string {
  let detail = '';
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string } };
    detail = parsed.error?.message ?? '';
  } catch {
    detail = bodyText.slice(0, 160);
  }
  if (status === 401 || status === 403) {
    return 'API key chưa đúng hoặc không có quyền dùng model này. Anh kiểm tra lại key trong Cài đặt nhé.';
  }
  if (status === 429) {
    return 'AI đang hết lượt miễn phí hoặc bị giới hạn tốc độ. Anh thử lại sau ít phút.';
  }
  if (status === 503 || status === 500) {
    return 'Máy chủ AI đang quá tải tạm thời (lỗi 503). App đã tự thử lại vài lần vẫn chưa được — anh chờ 1–2 phút rồi bấm chấm lại, hoặc đổi sang model khác trong Cài đặt.';
  }
  if (/no longer available|not found|not supported/i.test(detail)) {
    return 'Model này không còn dùng được cho tài khoản của anh. Anh đổi ô Model thành gemini-3.8-flash rồi bấm Lưu cài đặt AI và kiểm tra lại nhé.';
  }
  if (status === 400 && /model/i.test(detail)) {
    return 'Tên model chưa đúng. Anh sửa tên model trong Cài đặt rồi thử lại.';
  }
  return `AI báo lỗi ${status}${detail ? `: ${detail}` : ''}`;
}

async function postJsonWithRetry(
  url: string,
  headers: Record<string, string>,
  body: unknown
): Promise<{ ok: boolean; status: number; bodyText: string }> {
  const delaysMs = [0, 2000, 5000];
  let last = { ok: false, status: 0, bodyText: '' };
  for (const delay of delaysMs) {
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    last = { ok: response.ok, status: response.status, bodyText: await response.text() };
    if (response.ok) return last;
    // Chỉ thử lại khi máy chủ quá tải tạm thời; lỗi key/model/quota thử lại cũng không hết.
    if (response.status !== 503 && response.status !== 500) return last;
  }
  return last;
}

async function callGemini(settings: AiSettings, prompt: string): Promise<string> {
  const result = await postJsonWithRetry(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(settings.model)}:generateContent`,
    {
      'Content-Type': 'application/json',
      'x-goog-api-key': settings.apiKey
    },
    {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, responseMimeType: 'application/json' }
    }
  );
  if (!result.ok) throw new Error(httpErrorMessage(result.status, result.bodyText));
  const parsed = JSON.parse(result.bodyText) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  return (parsed.candidates?.[0]?.content?.parts ?? []).map((part) => part.text ?? '').join('');
}

async function callOpenAi(settings: AiSettings, prompt: string): Promise<string> {
  const result = await postJsonWithRetry('https://api.openai.com/v1/chat/completions', {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${settings.apiKey}`
  }, {
    model: settings.model,
    temperature: 0.2,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: 'Bạn là giáo viên chấm bài, luôn trả lời bằng JSON hợp lệ theo cấu trúc được yêu cầu.' },
      { role: 'user', content: prompt }
    ]
  });
  if (!result.ok) throw new Error(httpErrorMessage(result.status, result.bodyText));
  const parsed = JSON.parse(result.bodyText) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return parsed.choices?.[0]?.message?.content ?? '';
}

export async function gradeWriteBack(
  settings: AiSettings,
  items: GradeItem[],
  text: string
): Promise<GradeResult> {
  if (!settings.apiKey.trim()) throw new Error('Chưa có API key. Anh thêm key trong mục Cài đặt trước nhé.');
  if (!items.length) throw new Error('Chưa có thẻ nào để đối chiếu đáp án.');
  const prompt = buildGradePrompt(items, text, settings.strictness, settings.customInstruction);
  const raw = settings.provider === 'openai' ? await callOpenAi(settings, prompt) : await callGemini(settings, prompt);
  const grade = parseGradeJson(raw);
  if (!grade) throw new Error('AI trả về định dạng lạ, chưa đọc được kết quả. Anh bấm chấm lại giúp em.');
  return grade;
}

export async function testAiConnection(settings: AiSettings): Promise<string> {
  if (!settings.apiKey.trim()) throw new Error('Chưa có API key để kiểm tra.');
  const prompt = 'Trả lời DUY NHẤT bằng JSON: {"score": 100, "summary": "ket noi ok", "covered": [], "missing": [], "incorrect": [], "advice": ""}';
  const raw = settings.provider === 'openai' ? await callOpenAi(settings, prompt) : await callGemini(settings, prompt);
  if (!parseGradeJson(raw)) throw new Error('Kết nối được nhưng AI trả về định dạng lạ.');
  return `Kết nối OK với model ${settings.model}.`;
}
