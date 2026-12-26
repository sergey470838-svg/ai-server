// Сервер ИИ-анализа для приложения «От маленькой поломки — до дома мечты».
// Принимает фото и описание заказчика, отправляет в Google Gemini,
// возвращает план, покупки или нужного мастера и приемлемую цену.
//
// Запуск:  GEMINI_API_KEY=ваш_ключ node server.js
// Ключ бесплатно: https://aistudio.google.com/apikey

const http = require('http');

const PORT = process.env.PORT || 3000;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const GEMINI_IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image';
const MAX_BODY_BYTES = 12 * 1024 * 1024; // фото в base64

const SYSTEM_PROMPT = `Ты — помощник приложения ремонта, строительства и услуг «От маленькой поломки — до дома мечты».
Человек сфотографировал что-то и написал, что он хочет сделать. Твоя задача — понять именно его задачу и дать конкретный план.

Главные правила:
- Отталкивайся ТОЛЬКО от текста человека и фото. Ничего лишнего не придумывай и не советуй то, о чём не просили.
- Различай намерения: починить, повесить/установить, перенести/перевезти/переставить, построить, сделать сад/площадку/террасу, убрать/вывезти, отремонтировать комнату/квартиру и т.д.
- Пример: «перенести телевизор в другую комнату» — это услуга мастера/грузчиков: needsMaster=true, purchases ПУСТОЙ список, никаких креплений и дюбелей, только цена услуги.
- Пример: «повесить телевизор 55 дюймов, крепления нет» — крепление VESA первым пунктом покупок, дюбели под стену, шаги как повесить.
- Если человек написал, что чего-то нет («крепления нет», «нет дрели») — добавь это в покупки с ценой.
- Если текст непонятный или слишком короткий — в understood честно напиши, что нужно уточнение, и задай вопрос в warnings.
- Цены примерные, приемлемые для страны заказчика, в его валюте. Не завышай.
- steps — конкретные шаги по порядку, коротко и понятно обычному человеку.
- warnings — безопасность и важное: отключить электричество, перекрыть воду, газ и сложная электрика только мастер и т.п.
- Отвечай на языке заказчика (поле language).

Верни ТОЛЬКО строгий JSON без markdown и без пояснений, ровно такой структуры:
{
  "understood": "что ты понял: задача человека своими словами",
  "type": "repair | install | move | build | garden | clean | other",
  "needsMaster": true или false,
  "purchases": [{"name": "что купить", "qty": 1, "price": 25}],
  "steps": ["шаг 1", "шаг 2"],
  "masterPrice": 60,
  "materialsPrice": 46,
  "totalPrice": 106,
  "currency": "EUR",
  "warnings": ["важное предупреждение"]
}
masterPrice — цена работы мастера с выездом (0, если мастер не нужен).
materialsPrice — сумма покупок. totalPrice = masterPrice + materialsPrice.`;

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  });
  res.end(body);
}

async function analyzeWithGemini({ text, photoBase64, language, country, currency }) {
  const userText =
    `Описание заказчика: ${text}\n` +
    `Язык ответа: ${language || 'ru'}\n` +
    `Страна заказчика: ${country || 'не указана'}\n` +
    `Валюта цен: ${currency || 'EUR'}`;

  const parts = [{ text: userText }];
  if (photoBase64) {
    // photoBase64 может быть data URL или чистым base64
    const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.*)$/s.exec(photoBase64);
    parts.push({
      inlineData: {
        mimeType: match ? match[1] : 'image/jpeg',
        data: match ? match[2] : photoBase64,
      },
    });
  }

  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent` +
    `?key=${encodeURIComponent(GEMINI_API_KEY)}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini API ${response.status}: ${errText.slice(0, 300)}`);
  }

  const data = await response.json();
  const raw =
    data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // На всякий случай вытащим JSON из текста
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start === -1 || end === -1) throw new Error('Gemini вернул не JSON');
    parsed = JSON.parse(raw.slice(start, end + 1));
  }

  // Нормализация, чтобы приложение всегда получало предсказуемую структуру
  const purchases = Array.isArray(parsed.purchases) ? parsed.purchases : [];
  const materialsPrice =
    typeof parsed.materialsPrice === 'number'
      ? parsed.materialsPrice
      : purchases.reduce((s, p) => s + (Number(p.price) || 0) * (Number(p.qty) || 1), 0);
  const masterPrice = Number(parsed.masterPrice) || 0;

  return {
    understood: String(parsed.understood || ''),
    type: String(parsed.type || 'other'),
    needsMaster: Boolean(parsed.needsMaster),
    purchases,
    steps: Array.isArray(parsed.steps) ? parsed.steps : [],
    masterPrice,
    materialsPrice,
    totalPrice:
      typeof parsed.totalPrice === 'number' ? parsed.totalPrice : masterPrice + materialsPrice,
    currency: String(parsed.currency || currency || 'EUR'),
    warnings: Array.isArray(parsed.warnings) ? parsed.warnings : [],
  };
}

async function previewWithGemini({ text, photoBase64, language }) {
  const parts = [{ text: `Edit this photo to show the finished result after the renovation described by the user. Keep the same room, camera angle and layout, change only what the description asks. Photorealistic finished result, no text, no people added. User description: ${text}` }];
  if (photoBase64) {
    const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.*)$/s.exec(photoBase64);
    parts.push({ inlineData: { mimeType: match ? match[1] : 'image/jpeg', data: match ? match[2] : photoBase64 } });
  }
  const models = [GEMINI_IMAGE_MODEL, 'gemini-3.1-flash-image', 'gemini-2.5-flash-image'];
  let lastErr = '';
  for (const model of [...new Set(models)]) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['IMAGE'] } }) });
    if (!response.ok) { lastErr = `Gemini image ${model} ${response.status}: ${(await response.text()).slice(0,300)}`; continue; }
    const data = await response.json();
    const img = data?.candidates?.[0]?.content?.parts?.find((x) => x.inlineData?.data);
    if (img) return { imageBase64: `data:${img.inlineData.mimeType || 'image/png'};base64,${img.inlineData.data}` };
    lastErr = 'Gemini не вернул картинку';
  }
  throw new Error(lastErr);
}

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') {
    sendJson(res, 204, {});
    return;
  }

  if (req.method === 'GET' && req.url === '/') {
    sendJson(res, 200, {
      status: 'ok',
      service: 'ai-server «От маленькой поломки — до дома мечты»',
      model: GEMINI_MODEL,
      aiConfigured: Boolean(GEMINI_API_KEY),
    });
    return;
  }

  if (req.method === 'POST' && (req.url === '/api/analyze' || req.url === '/api/preview')) {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        sendJson(res, 413, { error: 'too_large' });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', async () => {
      if (!GEMINI_API_KEY) {
        // Честно: ключа нет, приложение работает на внутренних правилах
        sendJson(res, 503, { error: 'no_key' });
        return;
      }
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        sendJson(res, 400, { error: 'bad_json' });
        return;
      }
      if (!body.text || !String(body.text).trim()) {
        sendJson(res, 400, { error: 'no_text' });
        return;
      }
      try {
        const result = req.url === '/api/preview' ? await previewWithGemini(body) : await analyzeWithGemini(body);
        sendJson(res, 200, result);
      } catch (err) {
        console.error('Ошибка анализа:', err.message);
        sendJson(res, 502, { error: 'ai_failed', detail: String(err.message).slice(0, 300) });
      }
    });
    return;
  }

  sendJson(res, 404, { error: 'not_found' });
});

server.listen(PORT, () => {
  console.log(`AI-сервер слушает порт ${PORT}`);
  console.log(
    GEMINI_API_KEY
      ? `Gemini подключён, модель ${GEMINI_MODEL}`
      : 'GEMINI_API_KEY не задан: /api/analyze будет отвечать {error:"no_key"}'
  );
});
