class PopupManager {
    constructor() {
        this.currentTab = null;
        this.editableTexts = [];
        this.replacementRules = [];
        this.init();
    }

    async init() {
        await this.getCurrentTab();
        this.setupEventListeners();
        this.checkGutenbergStatus();
        this.loadSavedRules();
        this.loadSavedFormData(); // 加载保存的表单数据
        this.setupAutoSave(); // 设置自动保存
    }

    async getCurrentTab() {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        this.currentTab = tabs[0];
    }

    async sendMessageToTab(message) {
        if (!this.currentTab) await this.getCurrentTab();
        
        try {
            const response = await chrome.tabs.sendMessage(this.currentTab.id, message);
            return response;
        } catch (error) {
            console.error('消息发送失败:', error);
            if (error.message.includes('Could not establish connection')) {
                return { success: false, error: '请刷新页面后重试，插件连接已断开' };
            }
            return { success: false, error: error.message };
        }
    }

    async checkGutenbergStatus() {
        const statusEl = document.getElementById('status');
        const contentEl = document.getElementById('content');
        const notGutenbergEl = document.getElementById('notGutenberg');

        try {
            const response = await this.sendMessageToTab({ action: 'checkGutenberg' });
            
            if (response && response.isGutenberg) {
                statusEl.textContent = '✅ 古腾堡编辑器已检测到';
                statusEl.style.background = 'rgba(0, 115, 170, 0.2)';
                statusEl.style.color = '#0073aa';
                contentEl.style.display = 'block';
                notGutenbergEl.style.display = 'none';
            } else {
                statusEl.textContent = '❌ 未检测到古腾堡编辑器';
                statusEl.style.background = 'rgba(220, 53, 69, 0.2)';
                statusEl.style.color = '#dc3545';
                contentEl.style.display = 'none';
                notGutenbergEl.style.display = 'block';
            }
        } catch (error) {
            console.error('检测古腾堡状态失败:', error);
            statusEl.textContent = '⚠️ 检测失败，请刷新页面';
            statusEl.style.background = 'rgba(255, 193, 7, 0.2)';
            statusEl.style.color = '#856404';
            contentEl.style.display = 'none';
            notGutenbergEl.style.display = 'block';
        }
    }

    setupEventListeners() {
        // 扫描按钮
        document.getElementById('scanBtn').addEventListener('click', () => {
            this.scanElements();
        });

        // 高亮按钮
        document.getElementById('highlightBtn').addEventListener('click', () => {
            this.highlightElements();
        });

        // 取消高亮按钮
        document.getElementById('removeHighlightBtn').addEventListener('click', () => {
            this.removeHighlights();
        });

        // 移除手动替换相关功能

        // 刷新文字列表按钮
        document.getElementById('refreshTextsBtn').addEventListener('click', () => {
            this.scanElements();
        });

        // 智能生成按钮
        document.getElementById('generateBtn').addEventListener('click', () => {
            this.generateSmartContent();
        });

        // API测试按钮
        document.getElementById('testApiBtn').addEventListener('click', () => {
            this.testApiKey();
        });
    }

    async scanElements() {
        const scanInfo = document.getElementById('scanInfo');
        const textsList = document.getElementById('textsList');
        
        scanInfo.textContent = '正在扫描页面...';
        
        try {
            const response = await this.sendMessageToTab({ action: 'scanElements' });
            
            if (response && response.success) {
                this.editableTexts = response.texts;
                scanInfo.textContent = `✅ 发现 ${response.count} 个可编辑文字元素`;
                this.displayTextsList();
                this.updateResultInfo(`扫描完成，发现 ${response.count} 个文字元素`);
            } else {
                scanInfo.textContent = '❌ 扫描失败，请确保页面已加载完成';
            }
        } catch (error) {
            scanInfo.textContent = '⚠️ 扫描过程中出现错误';
            console.error('扫描失败:', error);
        }
    }

    displayTextsList() {
        const textsList = document.getElementById('textsList');
        
        if (this.editableTexts.length === 0) {
            textsList.innerHTML = '<div class="empty-state">暂未扫描到古腾堡文字块</div>';
            return;
        }

        const html = this.editableTexts.map((text, index) => `
            <div class="text-item">
                <div class="text-index">${index + 1}</div>
                <div class="text-content" title="${text.text}">
                    <span class="block-type">[${text.blockTypeName || text.blockType}]</span>
                    ${text.text}
                </div>
            </div>
        `).join('');

        textsList.innerHTML = html;
    }

    async highlightElements() {
        try {
            await this.sendMessageToTab({ action: 'highlightElements' });
            this.updateResultInfo('文字元素已高亮显示');
        } catch (error) {
            this.updateResultInfo('高亮显示失败');
        }
    }

    async removeHighlights() {
        try {
            await this.sendMessageToTab({ action: 'removeHighlights' });
            this.updateResultInfo('已取消高亮显示');
        } catch (error) {
            this.updateResultInfo('取消高亮失败');
        }
    }

    // 移除所有手动替换相关方法

    async loadSavedRules() {
        // 这个方法被 loadSavedData 替代
        await this.loadSavedData();
    }

    async generateSmartContent() {
        const siteTitle = document.getElementById('siteTitle').value.trim();
        const siteDescription = document.getElementById('siteDescription').value.trim();
        const keywords = document.getElementById('keywords').value.trim();
        const apiKey = document.getElementById('apiKey').value.trim();
        const claudeModel = document.getElementById('claudeModel').value;

        if (!siteTitle || !siteDescription || !keywords || !apiKey) {
            this.updateResultInfo('❌ 请填写完整的网站信息和API Key');
            return;
        }

        // 基本验证API Key
        if (apiKey.length < 10) {
            this.updateResultInfo('❌ API Key过短，请检查是否完整');
            return;
        }

        const generateBtn = document.getElementById('generateBtn');
        const originalText = generateBtn.textContent;
        generateBtn.textContent = '🔄 正在生成...';
        generateBtn.disabled = true;

        try {
            // 保存数据到本地
            await chrome.storage.local.set({ 
                apiKey, 
                siteTitle, 
                siteDescription, 
                keywords,
                claudeModel
            });

            const response = await this.sendMessageToTab({
                action: 'smartReplace',
                siteTitle,
                siteDescription,
                keywords,
                apiKey,
                claudeModel
            });

            if (response && response.success) {
                this.updateResultInfo(`✅ 智能生成完成！已替换 ${response.replacements} 个文字元素`);
                // 刷新文字列表
                setTimeout(() => {
                    this.scanElements();
                }, 1000);
            } else {
                this.updateResultInfo(`❌ 生成失败：${response?.error || '未知错误'}`);
            }
        } catch (error) {
            this.updateResultInfo(`⚠️ 生成过程中出现错误：${error.message}`);
        } finally {
            generateBtn.textContent = originalText;
            generateBtn.disabled = false;
        }
    }

    async testApiKey() {
        const apiKey = document.getElementById('apiKey').value.trim();
        
        if (!apiKey) {
            this.updateResultInfo('❌ 请先输入API Key');
            return;
        }

        if (apiKey.length < 10) {
            this.updateResultInfo('❌ API Key过短，请检查是否完整');
            return;
        }

        const testBtn = document.getElementById('testApiBtn');
        const originalText = testBtn.textContent;
        testBtn.textContent = '测试中...';
        testBtn.disabled = true;

        try {
            const response = await chrome.runtime.sendMessage({
                action: 'callClaudeAPI',
                apiKey: apiKey,
                prompt: '请简单回复"API测试成功"'
            });

            if (response && response.success) {
                this.updateResultInfo('✅ API Key 测试成功！');
            } else {
                this.updateResultInfo(`❌ API Key 测试失败：${response?.error || '未知错误'}`);
            }
        } catch (error) {
            this.updateResultInfo(`⚠️ API测试过程中出现错误：${error.message}`);
        } finally {
            testBtn.textContent = originalText;
            testBtn.disabled = false;
        }
    }

    async loadSavedData() {
        try {
            const result = await chrome.storage.local.get([
                'apiKey', 'siteTitle', 'siteDescription', 'keywords', 'claudeModel'
            ]);
            
            // 加载保存的表单数据
            if (result.siteTitle) document.getElementById('siteTitle').value = result.siteTitle;
            if (result.siteDescription) document.getElementById('siteDescription').value = result.siteDescription;
            if (result.keywords) document.getElementById('keywords').value = result.keywords;
            if (result.apiKey) document.getElementById('apiKey').value = result.apiKey;
            if (result.claudeModel) document.getElementById('claudeModel').value = result.claudeModel;
        } catch (error) {
            console.error('加载保存的数据失败:', error);
        }
    }

    // 加载保存的表单数据
    async loadSavedFormData() {
        try {
            const result = await chrome.storage.local.get(['formData']);
            if (result.formData) {
                // 恢复网站标题
                if (result.formData.siteTitle) {
                    document.getElementById('siteTitle').value = result.formData.siteTitle;
                }
                // 恢复业务描述
                if (result.formData.siteDescription) {
                    document.getElementById('siteDescription').value = result.formData.siteDescription;
                }
                // 恢复关键词
                if (result.formData.keywords) {
                    document.getElementById('keywords').value = result.formData.keywords;
                }
                console.log('表单数据已恢复');
            }
        } catch (error) {
            console.error('加载表单数据失败:', error);
        }
    }

    // 设置自动保存
    setupAutoSave() {
        // 获取需要保存的输入框
        const siteTitle = document.getElementById('siteTitle');
        const siteDescription = document.getElementById('siteDescription');
        const keywords = document.getElementById('keywords');
        
        // 保存表单数据的函数
        const saveFormData = () => {
            const formData = {
                siteTitle: siteTitle.value,
                siteDescription: siteDescription.value,
                keywords: keywords.value
            };
            
            chrome.storage.local.set({ formData: formData }, () => {
                console.log('表单数据已自动保存');
            });
        };
        
        // 监听输入事件，自动保存
        siteTitle.addEventListener('input', saveFormData);
        siteDescription.addEventListener('input', saveFormData);
        keywords.addEventListener('input', saveFormData);
        
        // 监听失焦事件，确保保存
        siteTitle.addEventListener('blur', saveFormData);
        siteDescription.addEventListener('blur', saveFormData);
        keywords.addEventListener('blur', saveFormData);
    }

    updateResultInfo(message) {
        const resultInfo = document.getElementById('resultInfo');
        resultInfo.textContent = message;
        
        // 8秒后清除消息
        setTimeout(() => {
            if (resultInfo.textContent === message) {
                resultInfo.textContent = '';
            }
        }, 8000);
    }
}

// 初始化弹窗管理器
document.addEventListener('DOMContentLoaded', () => {
    new PopupManager();
});