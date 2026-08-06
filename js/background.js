chrome.runtime.onInstalled.addListener(() => {
    // 扩展已安装
});

chrome.action.onClicked.addListener((tab) => {
    chrome.tabs.sendMessage(tab.id, {action: 'togglePlugin'});
});

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'openPopup') {
        chrome.action.openPopup();
        return true;
    }

    if (request.action === 'ping') {
        sendResponse({ success: true, message: 'pong' });
        return true;
    }

    if (request.action === 'progressUpdate') {
        return true;
    }

    if (request.action === 'callClaudeAPI') {
        callClaudeAPI(request.apiKey, request.prompt, request.model)
            .then(response => sendResponse(response))
            .catch(error => sendResponse({ success: false, error: error.message }));
        return true;
    }

    if (request.action === 'listModels') {
        listClaudeModels(request.apiKey)
            .then(response => sendResponse(response))
            .catch(error => sendResponse({ success: false, error: error.message }));
        return true;
    }

    if (request.action === 'unsplashSearch') {
        unsplashSearch(request.accessKey, request.query, request.page)
            .then(response => sendResponse(response))
            .catch(error => sendResponse({ success: false, error: error.message }));
        return true;
    }

    if (request.action === 'downloadImage') {
        downloadImage(request.url)
            .then(response => sendResponse(response))
            .catch(error => sendResponse({ success: false, error: error.message }));
        return true;
    }

    if (request.action === 'openaiListImageModels') {
        openaiListImageModels(request.apiKey)
            .then(response => sendResponse(response))
            .catch(error => sendResponse({ success: false, error: error.message }));
        return true;
    }

    if (request.action === 'openaiGenerateImage') {
        openaiGenerateImage(request.apiKey, request.model, request.prompt, request.size, request.quality)
            .then(response => sendResponse(response))
            .catch(error => sendResponse({ success: false, error: error.message }));
        return true;
    }

    return true;
});

async function unsplashSearch(accessKey, query, page) {
    if (!accessKey || accessKey.trim().length < 10) {
        throw new Error('缺少有效的 Unsplash Access Key');
    }
    if (!query || !query.trim()) {
        throw new Error('缺少图片搜索词');
    }

    const url = 'https://api.unsplash.com/search/photos' +
        '?query=' + encodeURIComponent(query.trim()) +
        '&per_page=30&page=' + (page || 1) +
        '&content_filter=high';

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 20000);

    let response;
    try {
        response = await fetch(url, {
            headers: {
                'Authorization': 'Client-ID ' + accessKey.trim(),
                'Accept-Version': 'v1'
            },
            signal: controller.signal
        });
    } catch (e) {
        clearTimeout(timeoutId);
        if (e.name === 'AbortError') throw new Error('Unsplash 请求超时');
        throw e;
    }
    clearTimeout(timeoutId);

    if (!response.ok) {
        if (response.status === 401) throw new Error('Unsplash Access Key 无效');
        if (response.status === 403) throw new Error('Unsplash 请求频率超限（免费档每小时50次），请稍后再试');
        throw new Error(`Unsplash 请求失败 (${response.status})`);
    }

    const data = await response.json();
    const photos = (data.results || []).map(p => ({
        id: p.id,
        raw: p.urls && p.urls.raw,
        thumb: p.urls && p.urls.thumb,
        alt: p.alt_description || ''
    })).filter(p => p.raw);

    if (photos.length === 0) {
        throw new Error(`搜索词"${query}"没有找到图片，请换一个英文搜索词`);
    }

    return { success: true, photos: photos, total: data.total || photos.length };
}

// 获取账户可用的图片生成模型，按能力排序（最佳在前）
async function openaiListImageModels(apiKey) {
    if (!apiKey || apiKey.trim().length < 10) {
        throw new Error('缺少有效的 OpenAI API Key');
    }

    const response = await fetch('https://api.openai.com/v1/models', {
        headers: { 'Authorization': 'Bearer ' + apiKey.trim() }
    });

    if (!response.ok) {
        if (response.status === 401) throw new Error('OpenAI API Key 无效');
        throw new Error(`获取模型列表失败 (${response.status})`);
    }

    const data = await response.json();
    const ids = (data.data || [])
        .map(m => m.id)
        .filter(id => /^(gpt-image|dall-e|chatgpt-image)/.test(id));

    if (ids.length === 0) {
        throw new Error('该账户没有可用的图片生成模型');
    }

    const rank = (id) => {
        if (id.startsWith('gpt-image-2')) return 0;
        if (id.startsWith('gpt-image-1.5')) return 1;
        if (id.startsWith('chatgpt-image')) return 2;
        if (id === 'gpt-image-1') return 3;
        if (id.startsWith('gpt-image-1-mini')) return 4;
        if (id === 'dall-e-3') return 5;
        return 6;
    };
    ids.sort((a, b) => rank(a) - rank(b));

    return { success: true, models: ids };
}

// 调用 OpenAI 生成图片，返回 base64（PNG）
async function openaiGenerateImage(apiKey, model, prompt, size, quality) {
    if (!apiKey || apiKey.trim().length < 10) throw new Error('缺少有效的 OpenAI API Key');
    if (!model) throw new Error('未选择图片模型');

    const body = { model: model, prompt: prompt, n: 1, size: size };

    if (model.startsWith('dall-e')) {
        body.response_format = 'b64_json';
        if (model === 'dall-e-3') {
            body.quality = quality === 'high' ? 'hd' : 'standard';
        }
    } else {
        // gpt-image / chatgpt-image 系列：quality 为 low/medium/high，默认返回 b64
        body.quality = quality || 'medium';
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 180000);

    let response;
    try {
        response = await fetch('https://api.openai.com/v1/images/generations', {
            method: 'POST',
            headers: {
                'Authorization': 'Bearer ' + apiKey.trim(),
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(body),
            signal: controller.signal
        });
    } catch (e) {
        clearTimeout(timeoutId);
        if (e.name === 'AbortError') throw new Error('图片生成超时（3分钟），请降低质量档位重试');
        throw e;
    }
    clearTimeout(timeoutId);

    if (!response.ok) {
        let message = `图片生成失败 (${response.status})`;
        try {
            const err = await response.json();
            if (err.error && err.error.message) message = `OpenAI: ${err.error.message}`;
        } catch (e) { /* 保留默认信息 */ }
        if (response.status === 401) message = 'OpenAI API Key 无效';
        if (response.status === 429) message = 'OpenAI 请求频率或额度超限，请稍后再试';
        throw new Error(message);
    }

    const data = await response.json();
    const b64 = data.data && data.data[0] && data.data[0].b64_json;
    if (!b64) {
        throw new Error('OpenAI 返回中没有图片数据');
    }

    return { success: true, base64: b64, contentType: 'image/png' };
}

// 下载图片并转 base64（内容脚本无法跨域下载，由后台代理）
async function downloadImage(url) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);

    let response;
    try {
        response = await fetch(url, { signal: controller.signal });
    } catch (e) {
        clearTimeout(timeoutId);
        if (e.name === 'AbortError') throw new Error('图片下载超时');
        throw e;
    }
    clearTimeout(timeoutId);

    if (!response.ok) {
        throw new Error(`图片下载失败 (${response.status})`);
    }

    const contentType = response.headers.get('content-type') || 'image/jpeg';
    const buffer = await response.arrayBuffer();

    let binary = '';
    const bytes = new Uint8Array(buffer);
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }

    return { success: true, base64: btoa(binary), contentType: contentType };
}

const API_TIMEOUT_MS = 60000;
const MAX_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 2000;

async function listClaudeModels(apiKey) {
    try {
        if (!apiKey || apiKey.length < 10) {
            throw new Error('API Key格式错误或过短');
        }

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 30000);

        let allModels = [];
        let afterId = null;
        let hasMore = true;

        while (hasMore) {
            let url = 'https://api.anthropic.com/v1/models?limit=100';
            if (afterId) {
                url += '&after_id=' + encodeURIComponent(afterId);
            }

            let response;
            try {
                response = await fetch(url, {
                    method: 'GET',
                    headers: {
                        'x-api-key': apiKey.trim(),
                        'anthropic-version': '2023-06-01',
                        'anthropic-dangerous-direct-browser-access': 'true'
                    },
                    signal: controller.signal
                });
            } catch (fetchError) {
                clearTimeout(timeoutId);
                throw fetchError;
            }

            if (!response.ok) {
                clearTimeout(timeoutId);
                const errorText = await response.text();
                if (response.status === 401) {
                    throw new Error('API Key无效或已过期');
                } else if (response.status === 403) {
                    throw new Error('API访问被拒绝，请检查权限');
                }
                throw new Error(`获取模型列表失败 (${response.status}): ${errorText}`);
            }

            const data = await response.json();
            if (data.data && Array.isArray(data.data)) {
                allModels.push(...data.data);
            }

            hasMore = data.has_more === true;
            if (hasMore && data.last_id) {
                afterId = data.last_id;
            } else {
                hasMore = false;
            }
        }

        clearTimeout(timeoutId);

        return {
            success: true,
            models: allModels
        };
    } catch (error) {
        if (error.name === 'AbortError') {
            return { success: false, error: '获取模型列表超时' };
        }
        return {
            success: false,
            error: error.message
        };
    }
}

async function callClaudeAPI(apiKey, prompt, model, retryCount = 0) {
    try {
        if (!apiKey || apiKey.length < 10) {
            throw new Error('API Key格式错误或过短');
        }

        if (!model) {
            throw new Error('未选择模型，请先测试API Key获取可用模型');
        }

        const requestBody = {
            model: model,
            max_tokens: 4096,
            messages: [{
                role: 'user',
                content: prompt
            }]
        };

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), API_TIMEOUT_MS);

        let response;
        try {
            response = await fetch('https://api.anthropic.com/v1/messages', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-api-key': apiKey.trim(),
                    'anthropic-version': '2023-06-01',
                    'anthropic-dangerous-direct-browser-access': 'true'
                },
                body: JSON.stringify(requestBody),
                signal: controller.signal
            });
        } finally {
            clearTimeout(timeoutId);
        }

        if (!response.ok) {
            const errorText = await response.text();

            if (response.status === 401) {
                throw new Error('API Key无效或已过期，请检查您的API Key');
            } else if (response.status === 403) {
                throw new Error('API访问被拒绝，请检查API Key权限或账户余额');
            } else if (response.status === 429) {
                if (retryCount < MAX_RETRIES) {
                    const delay = RETRY_BASE_DELAY_MS * Math.pow(2, retryCount);
                    await new Promise(resolve => setTimeout(resolve, delay));
                    return callClaudeAPI(apiKey, prompt, model, retryCount + 1);
                }
                throw new Error('请求过于频繁，已重试多次仍失败，请稍后再试');
            } else if (response.status >= 500) {
                if (retryCount < MAX_RETRIES) {
                    const delay = RETRY_BASE_DELAY_MS * Math.pow(2, retryCount);
                    await new Promise(resolve => setTimeout(resolve, delay));
                    return callClaudeAPI(apiKey, prompt, model, retryCount + 1);
                }
                throw new Error(`API服务器错误 (${response.status})，请稍后再试`);
            } else {
                throw new Error(`API调用失败 (${response.status}): ${errorText}`);
            }
        }

        const data = await response.json();

        // 拼接所有文本块（兼容返回中带 thinking 等非文本块的模型）
        const textParts = Array.isArray(data.content) ?
            data.content
                .filter(block => block && block.type === 'text' && typeof block.text === 'string')
                .map(block => block.text) :
            [];

        if (textParts.length > 0) {
            return {
                success: true,
                content: textParts.join('\n')
            };
        }

        // 没有文本内容时，把真实原因透出来方便排查
        console.warn('Claude API 返回中没有文本内容:', data);

        if (data.stop_reason === 'refusal') {
            throw new Error('模型拒绝生成该内容，请调整网站描述或关键词的表述后重试');
        }
        if (data.stop_reason === 'max_tokens') {
            throw new Error('输出在生成文本前就达到长度上限，请换用更新的模型重试');
        }
        if (data.type === 'error' && data.error) {
            throw new Error(`API返回错误: ${data.error.message || JSON.stringify(data.error)}`);
        }

        const detail = data.stop_reason ?
            `stop_reason=${data.stop_reason}` :
            JSON.stringify(data).slice(0, 200);
        throw new Error(`API返回中没有文本内容 (${detail})`);
    } catch (error) {
        if (error.name === 'AbortError') {
            if (retryCount < MAX_RETRIES) {
                const delay = RETRY_BASE_DELAY_MS * Math.pow(2, retryCount);
                await new Promise(resolve => setTimeout(resolve, delay));
                return callClaudeAPI(apiKey, prompt, model, retryCount + 1);
            }
            return { success: false, error: 'API请求超时，请检查网络连接后重试' };
        }

        if (error instanceof TypeError && error.message.includes('Failed to fetch')) {
            if (retryCount < MAX_RETRIES) {
                const delay = RETRY_BASE_DELAY_MS * Math.pow(2, retryCount);
                await new Promise(resolve => setTimeout(resolve, delay));
                return callClaudeAPI(apiKey, prompt, model, retryCount + 1);
            }
        }

        return { success: false, error: error.message };
    }
}
