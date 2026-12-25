// Кусок для приложения: настоящий ИИ-анализ через сервер.
// Вставить в приложение и вызывать вместо/перед внутренними правилами.
// Если сервер недоступен или ключа нет — возвращает null,
// и приложение работает на своих внутренних правилах, как раньше.

// Адрес сервера после публикации, например: 'https://remont-ai.onrender.com'
const AI_SERVER_URL = 'http://localhost:3000';

/**
 * @param {string} text — описание заказчика («перенести телевизор в другую комнату»)
 * @param {string|null} photo — фото data URL или base64, можно null
 * @param {{language?: string, country?: string, currency?: string}} opts
 * @returns {Promise<object|null>} план от ИИ или null для fallback на правила
 */
async function analyzeWithAI(text, photo, opts = {}) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const response = await fetch(AI_SERVER_URL + '/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        photoBase64: photo || undefined,
        language: opts.language || 'ru',
        country: opts.country || '',
        currency: opts.currency || 'EUR',
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!response.ok) return null; // no_key, ai_failed и т.д. → правила
    const data = await response.json();
    if (!data || data.error) return null;
    return data;
    // data: { understood, type, needsMaster, purchases:[{name,qty,price}],
    //         steps:[], masterPrice, materialsPrice, totalPrice, currency, warnings:[] }
  } catch {
    return null; // нет сети или сервер спит → правила
  }
}

// Пример использования в приложении:
// const ai = await analyzeWithAI(description, photoDataUrl, { language, country, currency });
// if (ai) { показать план от ИИ } else { показать план по внутренним правилам }
