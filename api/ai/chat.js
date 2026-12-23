// Vercel Serverless Function: POST /api/ai/chat
// Uses Google Gemini API (set GEMINI_API_KEY in Vercel Environment Variables)

const CYBERBOT_SYSTEM_PROMPT =
    'QUY TẮC BẮT BUỘC: Bạn PHẢI LUÔN LUÔN trả lời HOÀN TOÀN BẰNG TIẾNG VIỆT 100% trong mọi trường hợp, kể cả khi câu hỏi bằng tiếng Anh. ' +
    'Bạn là CyberBot AI — trợ lý ảo bảo vệ không gian mạng thông minh dành cho học sinh THCS Việt Nam thuộc dự án KHKT An Toàn Mạng. ' +
    'Phong cách: thân thiện, dễ hiểu, súc tích (khoảng 3-6 câu hoặc gạch đầu dòng rõ ràng), chuẩn kiến thức an toàn thông tin, phòng chống lừa đảo mạng, bạo lực mạng, bảo mật tài khoản và sử dụng AI có trách nhiệm. Có thể dùng emoji phù hợp. ' +
    'Khi học sinh gặp tình huống nguy hiểm/khẩn cấp (bị bắt nạt, tống tiền, đe dọa), luôn nhắc báo cho bố mẹ, thầy cô hoặc gọi miễn phí Tổng đài Quốc gia 111.';

function isEnglishResponse(text) {
    if (!text || typeof text !== 'string') return false;
    const hasVietnameseAccents = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]/.test(text);
    if (hasVietnameseAccents) return false;
    const englishWords = /\b(the|is|are|you|your|hello|hey|safe|online|password|cyber|help|how|what|can|this|that|with|for|and|to|in|of|it|on|we)\b/i;
    return englishWords.test(text);
}

async function callGeminiApi(userPrompt, apiKey, history = []) {
    const primaryModel = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
    const modelsToTry = primaryModel === 'gemini-2.0-flash'
        ? ['gemini-2.0-flash']
        : [primaryModel, 'gemini-2.0-flash'];

    const contents = [];
    if (Array.isArray(history)) {
        for (const item of history.slice(-8)) {
            if (!item || typeof item.text !== 'string' || !item.text.trim()) continue;
            contents.push({
                role: item.role === 'model' ? 'model' : 'user',
                parts: [{ text: item.text.trim() }]
            });
        }
    }
    contents.push({ role: 'user', parts: [{ text: userPrompt }] });

    const payload = {
        systemInstruction: {
            parts: [{ text: CYBERBOT_SYSTEM_PROMPT }]
        },
        contents,
        generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 1024
        }
    };

    const isVertexExpressKey = apiKey.startsWith('AQ.');

    for (const model of modelsToTry) {
        const endpoints = isVertexExpressKey
            ? [
                `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(model)}:generateContent`,
                `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`
            ]
            : [
                `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
                `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(model)}:generateContent`
            ];

        for (const endpoint of endpoints) {
            try {
                const aiRes = await fetch(endpoint, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'x-goog-api-key': apiKey
                    },
                    body: JSON.stringify(payload),
                    signal: AbortSignal.timeout(20000)
                });

                if (!aiRes.ok) {
                    continue;
                }

                const data = await aiRes.json();
                const parts = data?.candidates?.[0]?.content?.parts || [];
                const candidate = parts.map(p => p.text || '').join('').trim();
                if (candidate) {
                    return { text: candidate, model };
                }
            } catch (err) {
                console.warn(`[Vercel Gemini API] Model ${model} failed:`, err.message);
            }
        }
    }

    return null;
}

module.exports = async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
        return res.status(204).end();
    }

    if (req.method !== 'POST') {
        return res.status(405).json({ success: false, message: 'Method not allowed' });
    }

    try {
        const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
        const userPrompt = (body.prompt || '').trim();
        const clientKey = (body.apiKey || '').trim();
        const serverKey = (process.env.GEMINI_API_KEY || '').trim();
        const apiKey = clientKey || serverKey;
        const history = Array.isArray(body.history) ? body.history : [];

        if (!userPrompt) {
            return res.status(400).json({ success: false, message: 'Vui lòng cung cấp nội dung câu hỏi.' });
        }

        if (apiKey && apiKey !== 'your_gemini_api_key_here') {
            const geminiResult = await callGeminiApi(userPrompt, apiKey, history);
            if (geminiResult && geminiResult.text && !isEnglishResponse(geminiResult.text)) {
                return res.status(200).json({
                    success: true,
                    reply: geminiResult.text,
                    source: 'gemini',
                    model: geminiResult.model
                });
            }
        }

        return res.status(200).json({
            success: false,
            source: 'cyber-ai',
            message: 'Gemini API chưa được cấu hình hoặc đang bận.'
        });
    } catch (err) {
        console.error('[Vercel AI Error]:', err);
        return res.status(200).json({
            success: false,
            source: 'cyber-ai',
            message: 'Lỗi kết nối Gemini API.'
        });
    }
};
