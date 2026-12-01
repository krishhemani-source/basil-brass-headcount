// Checks the Gemini key + model with one tiny request. Run: npm run gemini:check
import { callGemini, geminiModel } from '../lib/ai/gemini';
(async () => {
  try {
    const r = await callGemini('Yes, coming with my wife. She is vegan.', null);
    console.log(`Gemini OK (${geminiModel()}):`, JSON.stringify(r));
  } catch (e) {
    console.log(`Gemini FAILED (${geminiModel()}):`, (e as Error).message.slice(0, 300));
  }
})();
