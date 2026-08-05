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

    return true;
});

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
