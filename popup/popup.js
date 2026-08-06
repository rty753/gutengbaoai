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
        this.setupProgressListener();
        this.checkGutenbergStatus();
        await this.loadSavedModels();
        await this.loadSavedData();
        this.setupAutoSave();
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
            if (error.message.includes('Could not establish connection')) {
                return { success: false, error: '请刷新页面后重试，插件连接已断开' };
            }
            return { success: false, error: error.message };
        }
    }

    setupProgressListener() {
        chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
            if (request.action === 'progressUpdate') {
                const generateBtn = document.getElementById('generateBtn');
                if (generateBtn && generateBtn.disabled) {
                    generateBtn.textContent = `步骤 ${request.step}/${request.totalSteps}: ${request.message}`;
                }
            }
        });
    }

    async checkGutenbergStatus() {
        const statusEl = document.getElementById('status');
        const contentEl = document.getElementById('content');
        const notGutenbergEl = document.getElementById('notGutenberg');

        try {
            const response = await this.sendMessageToTab({ action: 'checkGutenberg' });

            if (response && response.isGutenberg) {
                const editorNames = {
                    gutenberg: '古腾堡编辑器',
                    elementor: 'Elementor 编辑器'
                };
                const editorName = editorNames[response.editorType] || '编辑器';
                statusEl.textContent = `已检测到 ${editorName}`;
                statusEl.className = 'status status-ok';
            } else {
                statusEl.textContent = '未检测到受支持的编辑器';
                statusEl.className = 'status status-error';
                contentEl.style.display = 'none';
                notGutenbergEl.style.display = 'block';
            }
        } catch (error) {
            statusEl.textContent = '检测失败，请刷新页面';
            statusEl.className = 'status status-warn';
            contentEl.style.display = 'none';
            notGutenbergEl.style.display = 'block';
        }
    }

    setupEventListeners() {
        document.getElementById('scanBtn').addEventListener('click', () => {
            this.scanElements();
        });

        document.getElementById('highlightBtn').addEventListener('click', () => {
            this.highlightElements();
        });

        document.getElementById('removeHighlightBtn').addEventListener('click', () => {
            this.removeHighlights();
        });

        document.getElementById('refreshTextsBtn').addEventListener('click', () => {
            this.scanElements();
        });

        document.getElementById('generateBtn').addEventListener('click', () => {
            this.generateSmartContent();
        });

        document.getElementById('testApiBtn').addEventListener('click', () => {
            this.testApiKey();
        });

        document.getElementById('pinBtn').addEventListener('click', () => {
            this.pinToPage();
        });

        document.getElementById('replaceLinksBtn').addEventListener('click', () => {
            this.replaceButtonLinks();
        });

        document.getElementById('pinForImagesBtn').addEventListener('click', () => {
            this.pinToPage();
        });

        // 模型选择变更时立即保存
        document.getElementById('claudeModel').addEventListener('change', () => {
            const model = document.getElementById('claudeModel').value;
            if (model) {
                chrome.storage.local.set({ claudeModel: model });
            }
        });
    }

    // 把插件界面以可拖动浮动面板形式钉到页面上（popup 点外部必关闭是浏览器行为，无法更改）
    async pinToPage() {
        const response = await this.sendMessageToTab({ action: 'openFloatingPanel' });
        if (response && response.success) {
            window.close();
        } else {
            this.updateResultInfo('无法在当前页面打开面板，请刷新页面后重试');
        }
    }

    // ========== 模型管理 ==========

    formatModelDate(dateStr) {
        try {
            const date = new Date(dateStr);
            const year = date.getFullYear();
            const month = date.getMonth() + 1;
            return `${year}年${month}月`;
        } catch {
            return '';
        }
    }

    updateModelDropdown(models, selectedModelId) {
        const select = document.getElementById('claudeModel');
        const modelStatus = document.getElementById('modelStatus');

        // 过滤出 claude 聊天模型，排除嵌入/其他类型
        const chatModels = models.filter(m => m.id && m.id.startsWith('claude-'));

        if (chatModels.length === 0) {
            select.innerHTML = '<option value="">-- 未找到可用模型 --</option>';
            select.disabled = true;
            modelStatus.textContent = '未找到可用模型';
            modelStatus.className = 'model-status model-status-error';
            return;
        }

        // 按创建时间倒序排列（最新的在前）
        chatModels.sort((a, b) => {
            const dateA = new Date(a.created_at || 0);
            const dateB = new Date(b.created_at || 0);
            return dateB - dateA;
        });

        // 构建选项
        select.innerHTML = '';
        chatModels.forEach(model => {
            const option = document.createElement('option');
            option.value = model.id;
            const dateStr = model.created_at ? ` (${this.formatModelDate(model.created_at)})` : '';
            option.textContent = (model.display_name || model.id) + dateStr;
            select.appendChild(option);
        });

        select.disabled = false;

        // 恢复之前选择的模型
        if (selectedModelId) {
            const exists = chatModels.some(m => m.id === selectedModelId);
            if (exists) {
                select.value = selectedModelId;
            }
        }

        modelStatus.textContent = `已获取 ${chatModels.length} 个可用模型`;
        modelStatus.className = 'model-status model-status-ok';
    }

    async loadSavedModels() {
        try {
            const result = await chrome.storage.local.get(['savedModels', 'claudeModel']);
            if (result.savedModels && result.savedModels.length > 0) {
                this.updateModelDropdown(result.savedModels, result.claudeModel || '');
            }
        } catch (error) {
            // 静默
        }
    }

    async fetchAndSaveModels(apiKey) {
        const response = await chrome.runtime.sendMessage({
            action: 'listModels',
            apiKey: apiKey
        });

        if (response && response.success && response.models) {
            // 保存模型列表到本地存储
            await chrome.storage.local.set({ savedModels: response.models });

            // 获取当前选中的模型
            const currentModel = document.getElementById('claudeModel').value;
            this.updateModelDropdown(response.models, currentModel);

            return response.models;
        } else {
            throw new Error(response?.error || '获取模型列表失败');
        }
    }

    // ========== API 测试 ==========

    async testApiKey() {
        const apiKey = document.getElementById('apiKey').value.trim();

        if (!apiKey) {
            this.updateResultInfo('请先输入API Key');
            return;
        }

        if (apiKey.length < 10) {
            this.updateResultInfo('API Key过短，请检查是否完整');
            return;
        }

        const testBtn = document.getElementById('testApiBtn');
        const originalText = testBtn.textContent;
        testBtn.textContent = '连接中...';
        testBtn.disabled = true;

        try {
            // 保存 API Key
            await chrome.storage.local.set({ apiKey: apiKey });

            // 通过获取模型列表来验证 API Key
            const models = await this.fetchAndSaveModels(apiKey);
            const chatModels = models.filter(m => m.id && m.id.startsWith('claude-'));
            this.updateResultInfo(`API Key 验证成功！获取到 ${chatModels.length} 个可用模型`);
        } catch (error) {
            this.updateResultInfo(`API Key 测试失败：${error.message}`);
        } finally {
            testBtn.textContent = originalText;
            testBtn.disabled = false;
        }
    }

    // ========== 扫描与高亮 ==========

    async scanElements() {
        const scanInfo = document.getElementById('scanInfo');

        scanInfo.textContent = '正在扫描页面...';

        try {
            const response = await this.sendMessageToTab({ action: 'scanElements' });

            if (response && response.success) {
                this.editableTexts = response.texts;
                scanInfo.textContent = `发现 ${response.count} 个可编辑文字元素`;
                this.displayTextsList();
                this.updateResultInfo(`扫描完成，发现 ${response.count} 个文字元素`);
            } else {
                scanInfo.textContent = '扫描失败，请确保页面已加载完成';
            }
        } catch (error) {
            scanInfo.textContent = '扫描过程中出现错误';
        }
    }

    escapeHTML(str) {
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    displayTextsList() {
        const textsList = document.getElementById('textsList');

        if (this.editableTexts.length === 0) {
            textsList.innerHTML = '<div class="empty-state">暂未扫描到古腾堡文字块</div>';
            return;
        }

        const html = this.editableTexts.map((text, index) => {
            const safeText = this.escapeHTML(text.text);
            const safeType = this.escapeHTML(text.blockTypeName || text.blockType);
            return `
            <div class="text-item">
                <div class="text-index">${index + 1}</div>
                <div class="text-content" title="${safeText}">
                    <span class="block-type">[${safeType}]</span>
                    ${safeText}
                </div>
            </div>`;
        }).join('');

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

    // ========== 内容生成 ==========

    async generateSmartContent() {
        const siteTitle = document.getElementById('siteTitle').value.trim();
        const siteDescription = document.getElementById('siteDescription').value.trim();
        const keywords = document.getElementById('keywords').value.trim();
        const apiKey = document.getElementById('apiKey').value.trim();
        const claudeModel = document.getElementById('claudeModel').value;

        if (!apiKey) {
            this.updateResultInfo('请先输入API Key');
            return;
        }

        if (!claudeModel) {
            this.updateResultInfo('请先测试API Key并选择一个模型');
            return;
        }

        if (!siteTitle || !siteDescription || !keywords) {
            this.updateResultInfo('请填写完整的网站标题、描述和关键词');
            return;
        }

        const generateBtn = document.getElementById('generateBtn');
        const originalText = generateBtn.textContent;
        generateBtn.textContent = '步骤 1/3: 正在生成初始内容...';
        generateBtn.disabled = true;

        try {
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
                const total = response.total || response.replacements;
                const suffix = response.replacements < total ?
                    `（${total - response.replacements} 个未替换，可再次生成重试）` : '';
                this.updateResultInfo(`智能生成完成！已替换 ${response.replacements}/${total} 个文字元素${suffix}`);
                setTimeout(() => {
                    this.scanElements();
                }, 1000);
            } else {
                this.updateResultInfo(`生成失败：${response?.error || '未知错误'}`);
            }
        } catch (error) {
            this.updateResultInfo(`生成过程中出现错误：${error.message}`);
        } finally {
            generateBtn.textContent = originalText;
            generateBtn.disabled = false;
        }
    }

    // ========== 按钮链接替换 ==========

    async replaceButtonLinks() {
        const urls = document.getElementById('buttonLinks').value
            .split(/\n+/)
            .map(s => s.trim())
            .filter(Boolean);

        if (urls.length === 0) {
            this.updateResultInfo('请输入至少一个链接（每行一个）');
            return;
        }

        const btn = document.getElementById('replaceLinksBtn');
        const originalText = btn.textContent;
        btn.disabled = true;
        btn.textContent = '正在替换链接...';

        try {
            await chrome.storage.local.set({ buttonLinks: document.getElementById('buttonLinks').value });

            const response = await this.sendMessageToTab({ action: 'replaceButtonLinks', urls: urls });

            if (response && response.success) {
                this.updateResultInfo(`已替换 ${response.replaced}/${response.totalFound} 个按钮链接（${urls.length} 个URL循环分配）`);
            } else {
                this.updateResultInfo(`链接替换失败：${response?.error || '未知错误'}`);
            }
        } catch (error) {
            this.updateResultInfo(`链接替换出错：${error.message}`);
        } finally {
            btn.disabled = false;
            btn.textContent = originalText;
        }
    }

    // ========== 数据持久化 ==========

    async loadSavedData() {
        try {
            const result = await chrome.storage.local.get([
                'apiKey', 'siteTitle', 'siteDescription', 'keywords', 'claudeModel', 'buttonLinks'
            ]);

            if (result.buttonLinks) document.getElementById('buttonLinks').value = result.buttonLinks;

            if (result.siteTitle) document.getElementById('siteTitle').value = result.siteTitle;
            if (result.siteDescription) document.getElementById('siteDescription').value = result.siteDescription;
            if (result.keywords) document.getElementById('keywords').value = result.keywords;
            if (result.apiKey) document.getElementById('apiKey').value = result.apiKey;
            if (result.claudeModel) {
                const select = document.getElementById('claudeModel');
                // 只在下拉列表中确实存在这个值时才设置
                const optionExists = Array.from(select.options).some(o => o.value === result.claudeModel);
                if (optionExists) {
                    select.value = result.claudeModel;
                }
            }
        } catch (error) {
            // 静默
        }
    }

    setupAutoSave() {
        const siteTitle = document.getElementById('siteTitle');
        const siteDescription = document.getElementById('siteDescription');
        const keywords = document.getElementById('keywords');

        const saveFormData = () => {
            chrome.storage.local.set({
                siteTitle: siteTitle.value,
                siteDescription: siteDescription.value,
                keywords: keywords.value
            });
        };

        siteTitle.addEventListener('input', saveFormData);
        siteDescription.addEventListener('input', saveFormData);
        keywords.addEventListener('input', saveFormData);

        const buttonLinks = document.getElementById('buttonLinks');
        buttonLinks.addEventListener('input', () => {
            chrome.storage.local.set({ buttonLinks: buttonLinks.value });
        });
    }

    updateResultInfo(message) {
        const resultInfo = document.getElementById('resultInfo');
        resultInfo.textContent = message;

        setTimeout(() => {
            if (resultInfo.textContent === message) {
                resultInfo.textContent = '';
            }
        }, 8000);
    }
}

document.addEventListener('DOMContentLoaded', () => {
    new PopupManager();
});
