class GutenbergTextReplacer {
    constructor() {
        this.isGutenbergPage = false;
        this.textBlocks = [];
        this.replacementRules = [];
        this.init();
    }

    init() {
        this.detectGutenbergEditor();

        // 延迟再次检测（给Spectra等插件更多加载时间）
        setTimeout(() => {
            this.detectGutenbergEditor();
        }, 2000);

        this.setupMessageListener();
    }

    detectGutenbergEditor() {
        const isGutenberg = !!(
            (window.wp && window.wp.data && window.wp.data.select) ||
            document.querySelector('.block-editor') ||
            document.querySelector('.wp-block-post-content') ||
            document.querySelector('[data-type]') ||
            document.querySelector('.edit-post-layout') ||
            document.querySelector('.interface-skeleton') ||
            document.querySelector('.editor-styles-wrapper') ||
            document.querySelector('.uagb-block') ||
            document.querySelector('[class*="wp-block"]') ||
            (window.location.href.includes('post.php') || window.location.href.includes('post-new.php')) &&
            !document.querySelector('#postdivrich')
        );

        this.isGutenbergPage = isGutenberg;
        return isGutenberg;
    }

    scanForGutenbergBlocks() {
        this.textBlocks = [];

        if (!this.isGutenbergPage) {
            return this.textBlocks;
        }

        try {
            if (window.wp && window.wp.data && window.wp.data.select) {
                const blocks = window.wp.data.select('core/block-editor').getBlocks();
                this.textBlocks = this.extractTextBlocks(blocks);
            } else {
                this.scanGutenbergDOM();
            }
        } catch (error) {
            console.warn('扫描古腾堡块失败，使用备用方案:', error);
            this.scanGutenbergDOM();
        }

        return this.textBlocks;
    }

    extractTextBlocks(blocks) {
        const textBlocks = [];

        const textBlockTypes = [
            'core/paragraph',
            'core/heading',
            'core/list',
            'core/quote',
            'core/verse',
            'core/preformatted'
        ];

        const processBlocks = (blockList) => {
            blockList.forEach(block => {
                if (textBlockTypes.includes(block.name) && this.getBlockTextContent(block).trim()) {
                    textBlocks.push(block);
                }
                if (block.innerBlocks && block.innerBlocks.length > 0) {
                    processBlocks(block.innerBlocks);
                }
            });
        };

        processBlocks(blocks);
        return textBlocks;
    }

    getBlockTextContent(block) {
        if (!block.attributes) return '';

        switch (block.name) {
            case 'core/paragraph':
            case 'core/heading':
            case 'core/verse':
            case 'core/preformatted':
                return block.attributes.content || '';
            case 'core/quote':
                return block.attributes.value || '';
            case 'core/list':
                return block.attributes.values || '';
            default:
                return block.attributes.content || block.attributes.value || '';
        }
    }

    scanGutenbergDOM() {
        // 合并所有选择器为一次查询以提升性能
        const combinedSelector = [
            // 标准古腾堡块
            '[data-type="core/paragraph"] p',
            '[data-type="core/heading"] h1', '[data-type="core/heading"] h2', '[data-type="core/heading"] h3',
            '[data-type="core/heading"] h4', '[data-type="core/heading"] h5', '[data-type="core/heading"] h6',
            '[data-type="core/list"] li',
            '[data-type="core/quote"] p',
            '.wp-block-paragraph',
            '.wp-block-heading',
            '.wp-block-list li',
            '.wp-block-quote p',
            // Spectra (UAGB) 块
            '.uagb-block p',
            '.uagb-block h1', '.uagb-block h2', '.uagb-block h3', '.uagb-block h4', '.uagb-block h5', '.uagb-block h6',
            '.wp-block-uagb-advanced-heading',
            '.wp-block-uagb-info-box .uagb-ifb-title',
            '.wp-block-uagb-info-box .uagb-ifb-desc',
            '.wp-block-uagb-call-to-action .uagb-cta-title',
            '.wp-block-uagb-call-to-action .uagb-cta-text',
            // UAGB Counter 块
            '.wp-block-uagb-counter .uagb-counter__title',
            // 按钮
            '.uagb-buttons-repeater .uagb-button__link',
            '.wp-block-button .wp-block-button__link',
            '.wp-block-uagb-buttons .uagb-button__link',
            // Testimonial
            '.uagb-tm__desc',
            '.uagb-tm__author-name',
            // 通用块选择器
            '[class*="wp-block-"] p',
            '[class*="wp-block-"] h1', '[class*="wp-block-"] h2', '[class*="wp-block-"] h3',
            '[class*="wp-block-"] h4', '[class*="wp-block-"] h5', '[class*="wp-block-"] h6',
            '[class*="wp-block-"] span',
            '[class*="wp-block-"] a',
            // 通用UAGB选择器
            '[class*="uagb-"] span',
            '[class*="uagb-"] a',
            '[class*="uagb-"] p',
            '[class*="uagb-"] h1', '[class*="uagb-"] h2', '[class*="uagb-"] h3',
            '[class*="uagb-"] h4', '[class*="uagb-"] h5', '[class*="uagb-"] h6',
            // 编辑器通用
            '.editor-styles-wrapper p',
            '.editor-styles-wrapper h1', '.editor-styles-wrapper h2', '.editor-styles-wrapper h3',
            '.editor-styles-wrapper h4', '.editor-styles-wrapper h5', '.editor-styles-wrapper h6',
            '.editor-styles-wrapper span',
            '.editor-styles-wrapper a'
        ].join(', ');

        const processedElements = new Set();
        const elements = document.querySelectorAll(combinedSelector);

        elements.forEach(element => {
            if (processedElements.has(element)) return;
            processedElements.add(element);

            const text = element.textContent.trim();
            if (text.length > 2 && text.length < 500) {
                const blockElement = element.closest('[data-type]') || element.closest('[class*="wp-block-"]');
                let blockType = 'unknown';

                if (blockElement) {
                    blockType = blockElement.getAttribute('data-type') ||
                               (blockElement.className.match(/wp-block-[\w-]+/) || ['unknown'])[0];
                } else if (element.className.includes('uagb-')) {
                    blockType = (element.className.match(/uagb-[\w-]+/) || ['uagb-block'])[0];
                }

                const mockBlock = {
                    name: blockType,
                    clientId: blockElement ?
                             (blockElement.getAttribute('data-block') || 'dom-' + Date.now() + Math.random()) :
                             'dom-fallback-' + Math.random(),
                    attributes: { content: text },
                    element: element,
                    isDOMBlock: true
                };

                this.textBlocks.push(mockBlock);
            }
        });

        this.scanSpecificCounterBlocks();
    }

    scanSpecificCounterBlocks() {
        const specificCounters = [
            { containerClass: 'uagb-block-e9dc0748', title: 'Offices', identifier: 'counter-offices' },
            { containerClass: 'uagb-block-f2816807', title: 'Employees', identifier: 'counter-employees' },
            { containerClass: 'uagb-block-cfb0b899', title: 'Clients', identifier: 'counter-clients' },
            { containerClass: 'uagb-block-3b56793a', title: 'Countries', identifier: 'counter-countries' }
        ];

        specificCounters.forEach(counter => {
            const container = document.querySelector(`.${counter.containerClass}`);
            if (!container) return;

            // 数字元素
            const numberElement = container.querySelector('.uagb-counter-block-number');
            if (numberElement) {
                this.addCounterBlock(numberElement, counter, 'number', 'uagb/counter-number');
            }

            // 后缀元素
            const suffixElement = container.querySelector('.uagb-counter-block-suffix');
            if (suffixElement) {
                this.addCounterBlock(suffixElement, counter, 'suffix', 'uagb/counter-suffix');
            }

            // 标题元素
            const titleElement = container.querySelector('.uagb-counter__title');
            if (titleElement) {
                this.addCounterBlock(titleElement, counter, 'title', 'uagb/counter-title');
            }
        });
    }

    addCounterBlock(element, counter, type, blockName) {
        const identifier = `${counter.identifier}-${type}`;
        const exists = this.textBlocks.some(block => block.counterIdentifier === identifier);
        if (exists) return;

        this.textBlocks.push({
            name: blockName,
            clientId: `counter-${type}-${counter.containerClass}`,
            attributes: {
                content: element.textContent.trim(),
                counterType: type,
                originalTitle: counter.title
            },
            element: element,
            isDOMBlock: true,
            isCounterBlock: true,
            counterIdentifier: identifier
        });
    }

    shouldSkipElement(element) {
        const skipSelectors = [
            'nav', 'header', 'footer', 'aside',
            '.menu', '.navigation', '.nav',
            '.header', '.footer', '.sidebar',
            'script', 'style', 'noscript',
            '[role="navigation"]'
        ];

        return skipSelectors.some(selector => {
            return element.closest(selector) || element.matches(selector);
        });
    }

    highlightGutenbergBlocks() {
        this.scanForGutenbergBlocks();
        this.textBlocks.forEach((block, index) => {
            let targetElement;

            if (block.isDOMBlock && block.element) {
                targetElement = block.element;
            } else {
                targetElement = document.querySelector(`[data-block="${block.clientId}"]`);
                if (!targetElement) {
                    const blockElements = document.querySelectorAll('[data-type]');
                    for (let el of blockElements) {
                        if (el.getAttribute('data-block') === block.clientId ||
                            el.querySelector(`[data-block="${block.clientId}"]`)) {
                            targetElement = el;
                            break;
                        }
                    }
                }
            }

            if (targetElement) {
                targetElement.classList.add('gutenberg-text-replacer-highlight');
                targetElement.setAttribute('data-replacer-index', index);

                const badge = document.createElement('div');
                badge.className = 'gutenberg-text-replacer-badge';
                badge.textContent = index + 1;

                const rect = targetElement.getBoundingClientRect();
                badge.style.position = 'fixed';
                badge.style.top = (rect.top + window.scrollY - 10) + 'px';
                badge.style.left = (rect.left + window.scrollX - 10) + 'px';

                document.body.appendChild(badge);
            }
        });
    }

    removeHighlights() {
        document.querySelectorAll('.gutenberg-text-replacer-highlight').forEach(element => {
            element.classList.remove('gutenberg-text-replacer-highlight');
            element.removeAttribute('data-replacer-index');
        });
        document.querySelectorAll('.gutenberg-text-replacer-badge').forEach(badge => {
            badge.remove();
        });
    }

    replaceText(rules) {
        if (!Array.isArray(rules)) return;

        this.replacementRules = rules;
        let totalReplacements = 0;

        this.scanForGutenbergBlocks();

        this.textBlocks.forEach(block => {
            let currentText = this.getBlockTextContent(block);
            let hasChanges = false;

            rules.forEach(rule => {
                if (rule.oldText && rule.newText) {
                    const regex = new RegExp(rule.oldText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
                    if (regex.test(currentText)) {
                        currentText = currentText.replace(regex, rule.newText);
                        hasChanges = true;
                        totalReplacements++;
                    }
                }
            });

            if (hasChanges) {
                this.updateBlockContent(block, currentText);
            }
        });

        return totalReplacements;
    }

    updateBlockContent(block, newText) {
        try {
            if (block.isDOMBlock) {
                return this.updateDOMBlock(block, newText);
            } else {
                return this.updateGutenbergBlock(block, newText);
            }
        } catch (error) {
            console.error('更新块内容失败:', error);
            return false;
        }
    }

    updateGutenbergBlock(block, newText) {
        try {
            if (!window.wp || !window.wp.data) {
                throw new Error('WordPress API 不可用');
            }

            const { dispatch } = window.wp.data;
            const blockEditor = dispatch('core/block-editor');

            if (!blockEditor || !blockEditor.updateBlockAttributes) {
                throw new Error('块编辑器API不可用');
            }

            let attributes = {};

            switch (block.name) {
                case 'core/paragraph':
                case 'core/heading':
                case 'core/verse':
                case 'core/preformatted':
                    attributes.content = newText;
                    break;
                case 'core/quote':
                    attributes.value = newText;
                    break;
                case 'core/list':
                    attributes.values = newText;
                    break;
                default:
                    attributes.content = newText;
            }

            blockEditor.updateBlockAttributes(block.clientId, attributes);
            return true;

        } catch (error) {
            console.warn('古腾堡API更新失败:', error);
            return false;
        }
    }

    updateDOMBlock(block, newText) {
        try {
            if (block.element) {
                // 使用textContent防止XSS注入
                block.element.textContent = newText;

                // 触发DOM事件
                this.triggerDOMEvents(block.element);

                return true;
            }
            return false;
        } catch (error) {
            console.warn('DOM块更新失败:', error);
            return false;
        }
    }

    triggerDOMEvents(element) {
        const events = ['input', 'change', 'blur', 'keyup'];

        events.forEach(eventType => {
            try {
                const event = new Event(eventType, {
                    bubbles: true,
                    cancelable: true
                });
                element.dispatchEvent(event);
            } catch (e) {
                // 事件触发失败可静默忽略
            }
        });
    }

    async smartReplace(siteTitle, siteDescription, keywords, apiKey, claudeModel) {
        this.scanForGutenbergBlocks();

        if (this.textBlocks.length === 0) {
            return { success: false, error: '未找到可编辑的文字块' };
        }

        try {
            const replacements = await this.generateContent(
                this.textBlocks,
                siteTitle,
                siteDescription,
                keywords,
                apiKey,
                claudeModel
            );

            let totalReplacements = 0;
            replacements.forEach((newText, index) => {
                if (newText && this.textBlocks[index]) {
                    const success = this.updateBlockContent(this.textBlocks[index], newText);
                    if (success) totalReplacements++;
                }
            });

            this.triggerGutenbergSaveState();

            return { success: true, replacements: totalReplacements };
        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    triggerGutenbergSaveState() {
        try {
            if (window.wp && window.wp.data && window.wp.data.dispatch) {
                const coreEditor = window.wp.data.dispatch('core/editor');
                if (coreEditor && coreEditor.editPost) {
                    coreEditor.editPost({ status: 'draft' });

                    const coreEditorSelect = window.wp.data.select('core/editor');
                    if (coreEditorSelect && coreEditorSelect.isEditedPostDirty && !coreEditorSelect.isEditedPostDirty()) {
                        coreEditor.editPost({ title: coreEditorSelect.getEditedPostAttribute('title') });
                    }
                }
            }
        } catch (error) {
            console.warn('触发保存状态失败:', error);
        }
    }

    // --- 内容生成辅助函数（从 generateContent 拆分出） ---

    buildInitialPrompt(blocks, siteTitle, siteDescription, keywordArray, targetTotal, keywordDensity) {
        return `你是一个专业的SEO内容创作专家。请为以下WordPress网站生成优质的文字内容。

网站信息：
- 网站标题：${siteTitle}
- 业务描述：${siteDescription}
- 核心关键词：${keywordArray.join(', ')}

🎯 SEO目标：确保页面总字数至少${targetTotal}字，提升搜索引擎排名

需要替换的页面块：
${blocks.map((block, i) => {
    const content = this.getBlockTextContent(block);
    const blockTypeName = this.getBlockTypeDisplayName(block.name);
    return `${i + 1}. [${blockTypeName}] ${content}`;
}).join('\n')}

内容创作要求：
1. **SEO优化**：页面总字数达到${targetTotal}字以上，提升搜索排名效果
2. **关键词布局**：自然分布关键词"${keywordArray.join('", "')}"，约${keywordDensity}次使用，密度2%
3. **内容质量**：
   - 标题(H1-H6)内容丰富有价值，不限制长度，越详细越好
   - 段落内容详实，提供有价值信息
   - 保持专业性和可读性
4. **用户体验**：内容自然流畅，有吸引力，提升转化率
5. **格式保持**：保持原有HTML格式和标签

请生成高质量、对SEO有利的内容，每个块的新内容用 ||| 分隔：`;
    }

    buildOptimizePrompt(parts, siteTitle, siteDescription, keywordArray) {
        return `你是一个专业的SEO优化专家。请优化以下内容，使其更符合SEO要求。

网站核心信息：
- 网站标题：${siteTitle}
- 业务描述：${siteDescription}
- 核心关键词：${keywordArray.join(', ')}

当前生成的内容（需要优化）：
${parts.map((part, i) => `内容块${i + 1}: ${part}`).join('\n\n')}

优化要求：
1. **关键词优化**：
   - 确保核心关键词"${keywordArray[0]}"在内容中占比最高
   - 每个内容块都要包含至少一次核心关键词
   - 关键词分布自然，避免堆砌

2. **内容过滤**：
   - 删除或替换这些词：培训、学院、报告、课程、教育、学习
   - 替换为更商业化的词汇：服务、解决方案、专业、定制、优化

3. **内容质量**：
   - 保持专业性和商业性
   - 确保内容与${siteDescription}高度相关
   - 每个块的内容都要有价值，不要空洞

4. **保持格式**：
   - 保持${parts.length}个内容块
   - 每个块之间用 ||| 分隔
   - 不要添加序号或额外标记

请直接输出优化后的${parts.length}个内容块，用 ||| 分隔：`;
    }

    buildFixMechanicalPrompt(parts, keywordArray) {
        return `请检查并修复内容中的机械组合问题。

当前内容：
${parts.map((part, i) => `内容块${i + 1}: ${part}`).join('\n\n')}

唯一任务：
修复类似"XX行业${keywordArray[0]}"或"XX领域${keywordArray[0]}"这种机械组合。

举例说明（以"印度支付系统"为例）：
❌ 错误："电信运营印度支付系统"、"农业科技印度支付系统"
✅ 正确："印度支付系统解决方案"、"专业的印度支付系统服务"

修复规则：
1. 只修改明显的机械组合
2. 其他内容完全保持不变
3. 保持${parts.length}个内容块
4. 保持每个块的长度不变
5. 用 ||| 分隔

直接输出修复后的${parts.length}个内容块，用 ||| 分隔：`;
    }

    parseAIResponse(content) {
        // 清理内容：移除解释文字
        const cleanLines = content.split('\n').filter(line => {
            const trimmed = line.trim();
            if (trimmed.includes('开始生成') ||
                trimmed.includes('每个元素') ||
                trimmed.includes('分割符') ||
                trimmed.includes('以下是') ||
                trimmed.includes('为您生成') ||
                trimmed.includes('优化后') ||
                trimmed.length < 3) {
                return false;
            }
            return true;
        });

        const cleaned = cleanLines.join('\n');

        // 分割并清理每一块
        return cleaned.split('|||').map(text => {
            let part = text.trim();
            // 移除序号
            part = part.replace(/^[\d]+[\.\、\)\]\：\:]\s*/, '');
            // 移除markdown标记
            part = part.replace(/^[\*\-\+]\s+/, '');
            // 移除引号
            part = part.replace(/^["'`]|["'`]$/g, '');
            return part.trim();
        }).filter(text => text.length > 2);
    }

    applyBlacklist(parts) {
        const replacements = {
            '培训': '服务',
            '学院': '中心',
            '报告': '方案',
            '课程': '项目',
            '教育': '专业',
            '学习': '了解',
            '教学': '指导',
            '授课': '咨询'
        };

        return parts.map(part => {
            let cleaned = part;
            Object.entries(replacements).forEach(([word, replacement]) => {
                if (cleaned.includes(word)) {
                    cleaned = cleaned.replace(new RegExp(word, 'g'), replacement);
                }
            });
            return cleaned;
        });
    }

    async callAPI(apiKey, prompt, claudeModel) {
        try {
            const response = await chrome.runtime.sendMessage({
                action: 'callClaudeAPI',
                apiKey: apiKey,
                prompt: prompt,
                model: claudeModel
            });
            return response;
        } catch (error) {
            if (error.message.includes('Extension context invalidated')) {
                throw new Error('插件需要重新加载，请刷新页面后重试');
            }
            throw error;
        }
    }

    sendProgress(step, total, message) {
        try {
            chrome.runtime.sendMessage({
                action: 'progressUpdate',
                step: step,
                totalSteps: total,
                message: message
            });
        } catch (e) {
            // 静默忽略
        }
    }

    async generateContent(blocks, siteTitle, siteDescription, keywords, apiKey, claudeModel) {
        const keywordArray = keywords.split(',').map(k => k.trim()).filter(k => k);

        const currentTotal = blocks.reduce((sum, block) => {
            const content = this.getBlockTextContent(block);
            return sum + (content ? content.split(' ').length : 0);
        }, 0);

        let targetTotal = Math.max(800, currentTotal);
        if (currentTotal < 800) {
            targetTotal = 1000;
        }

        const keywordDensity = Math.max(2, Math.round(targetTotal * 0.02));

        // 第一步：初始生成
        this.sendProgress(1, 3, '正在生成初始内容...');
        const prompt = this.buildInitialPrompt(blocks, siteTitle, siteDescription, keywordArray, targetTotal, keywordDensity);

        const response = await this.callAPI(apiKey, prompt, claudeModel);

        if (!response || !response.success) {
            throw new Error(`API调用失败: ${response?.error || '未知错误'}`);
        }

        let parts = this.parseAIResponse(response.content);

        // 第二步：SEO 优化
        this.sendProgress(2, 3, '正在进行SEO优化...');
        try {
            const optimizePrompt = this.buildOptimizePrompt(parts, siteTitle, siteDescription, keywordArray);
            const optimizeResponse = await this.callAPI(apiKey, optimizePrompt, claudeModel);

            if (optimizeResponse && optimizeResponse.success) {
                const optimizedParts = this.parseAIResponse(optimizeResponse.content);
                const cleanedParts = this.applyBlacklist(optimizedParts);

                if (cleanedParts.length === parts.length) {
                    parts = cleanedParts;
                }
            }
        } catch (error) {
            console.warn('内容优化失败，使用原始内容:', error);
        }

        // 第三步：修复机械组合
        this.sendProgress(3, 3, '正在修复机械组合问题...');
        try {
            const fixPrompt = this.buildFixMechanicalPrompt(parts, keywordArray);
            const fixResponse = await this.callAPI(apiKey, fixPrompt, claudeModel);

            if (fixResponse && fixResponse.success) {
                const fixedParts = this.parseAIResponse(fixResponse.content);
                if (fixedParts.length === parts.length) {
                    parts = fixedParts;
                }
            }
        } catch (error) {
            console.warn('修复机械组合失败，使用原内容:', error);
        }

        return parts;
    }

    getBlockTypeDisplayName(blockName) {
        const displayNames = {
            'core/paragraph': '段落',
            'core/heading': '标题',
            'core/list': '列表',
            'core/quote': '引用',
            'core/verse': '诗句',
            'core/preformatted': '预格式化文本',
            'uagb/counter': '计数器',
            'uagb/counter-number': '计数器数字',
            'uagb/counter-suffix': '计数器后缀',
            'uagb/counter-title': '计数器标题',
            'unknown': '文字块'
        };
        return displayNames[blockName] || '文字块';
    }

    getEditableTexts() {
        this.scanForGutenbergBlocks();
        return this.textBlocks.map((block, index) => ({
            index: index,
            text: this.getBlockTextContent(block).trim(),
            blockType: block.name,
            blockTypeName: this.getBlockTypeDisplayName(block.name),
            clientId: block.clientId,
            isDOMBlock: block.isDOMBlock || false,
            isCounterBlock: block.isCounterBlock || false,
            counterIdentifier: block.counterIdentifier || null
        }));
    }

    async checkConnection() {
        try {
            await chrome.runtime.sendMessage({action: 'ping'});
            return true;
        } catch (error) {
            return false;
        }
    }

    setupMessageListener() {
        chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
            switch(request.action) {
                case 'scanElements': {
                    const texts = this.getEditableTexts();
                    sendResponse({success: true, texts: texts, count: texts.length});
                    break;
                }

                case 'highlightElements':
                    this.highlightGutenbergBlocks();
                    sendResponse({success: true});
                    break;

                case 'removeHighlights':
                    this.removeHighlights();
                    sendResponse({success: true});
                    break;

                case 'replaceText': {
                    const replacements = this.replaceText(request.rules);
                    sendResponse({success: true, replacements: replacements});
                    break;
                }

                case 'smartReplace':
                    this.smartReplace(
                        request.siteTitle,
                        request.siteDescription,
                        request.keywords,
                        request.apiKey,
                        request.claudeModel
                    ).then(result => sendResponse(result));
                    break;

                case 'checkGutenberg':
                    sendResponse({isGutenberg: this.isGutenbergPage});
                    break;

                default:
                    sendResponse({success: false, error: 'Unknown action'});
            }
            return true;
        });
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        new GutenbergTextReplacer();
    });
} else {
    new GutenbergTextReplacer();
}
