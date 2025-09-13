chrome.runtime.onInstalled.addListener(() => {
    console.log('Elementor 文字批量替换工具已安装');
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
    
    if (request.action === 'callClaudeAPI') {
        callClaudeAPI(request.apiKey, request.prompt, request.model)
            .then(response => sendResponse(response))
            .catch(error => sendResponse({ success: false, error: error.message }));
        return true; // 保持消息通道开放
    }
    
    return true;
});

async function callClaudeAPI(apiKey, prompt, model = 'claude-3-5-sonnet-20241022') {
    try {
        console.log('开始调用Claude API...');
        console.log('API Key长度:', apiKey ? apiKey.length : 0);
        
        // 验证API Key格式 - 支持多种格式
        if (!apiKey || apiKey.length < 10) {
            throw new Error('API Key格式错误或过短');
        }
        
        // Claude API Key可能的格式
        const validPrefixes = ['sk-ant-', 'claude-', 'anthropic-'];
        const isValidFormat = validPrefixes.some(prefix => apiKey.startsWith(prefix)) || 
                              apiKey.match(/^[a-zA-Z0-9_-]{20,}$/);
        
        if (!isValidFormat) {
            console.warn('API Key格式可能不标准，但仍尝试调用');
        }

        const requestBody = {
            model: model,
            max_tokens: 3000,
            messages: [{
                role: 'user',
                content: prompt
            }]
        };
        
        console.log('使用模型:', model);

        console.log('请求体:', JSON.stringify(requestBody, null, 2));

        const response = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': apiKey.trim(),
                'anthropic-version': '2023-06-01',
                'anthropic-dangerous-direct-browser-access': 'true'
            },
            body: JSON.stringify(requestBody)
        });

        console.log('API响应状态:', response.status);
        
        if (!response.ok) {
            const errorText = await response.text();
            console.error('API错误详情:', errorText);
            
            if (response.status === 401) {
                throw new Error('API Key无效或已过期，请检查您的API Key');
            } else if (response.status === 403) {
                throw new Error('API访问被拒绝，请检查API Key权限或账户余额');
            } else if (response.status === 429) {
                throw new Error('请求过于频繁，请稍后再试');
            } else {
                throw new Error(`API调用失败 (${response.status}): ${errorText}`);
            }
        }

        const data = await response.json();
        console.log('API返回数据:', data);
        
        if (data.content && data.content[0] && data.content[0].text) {
            return {
                success: true,
                content: data.content[0].text
            };
        } else {
            throw new Error('API返回数据格式错误');
        }
    } catch (error) {
        console.error('Claude API调用失败:', error);
        return {
            success: false,
            error: error.message
        };
    }
}