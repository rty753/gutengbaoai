class GutenbergTextReplacer {
    constructor() {
        this.isGutenbergPage = false;
        this.textBlocks = [];
        this.originalTexts = new Map();
        this.replacementRules = [];
        this.init();
    }

    init() {
        // 检测是否为古腾堡编辑器页面
        this.detectGutenbergEditor();
        
        // 延迟再次检测（给Spectra等插件更多加载时间）
        setTimeout(() => {
            this.detectGutenbergEditor();
        }, 2000);
        
        this.setupMessageListener();
        // this.createFloatingButton(); // 注释掉悬浮按钮，避免遮挡页面内容
        this.observePageChanges();
    }

    detectGutenbergEditor() {
        // 扩展的古腾堡编辑器检测（包含Spectra等增强插件）
        const isGutenberg = !!(
            // WordPress API检测
            (window.wp && window.wp.data && window.wp.data.select) ||
            
            // DOM结构检测 - 多种可能的标识
            document.querySelector('.block-editor') ||
            document.querySelector('.wp-block-post-content') ||
            document.querySelector('[data-type]') ||
            document.querySelector('.edit-post-layout') ||
            document.querySelector('.interface-skeleton') ||
            document.querySelector('.editor-styles-wrapper') ||
            
            // Spectra和其他增强插件检测
            document.querySelector('.uagb-block') ||
            document.querySelector('[class*="wp-block"]') ||
            
            // 通过URL判断（页面编辑器）
            (window.location.href.includes('post.php') || window.location.href.includes('post-new.php')) &&
            !document.querySelector('#postdivrich') // 不是经典编辑器
        );
        
        this.isGutenbergPage = isGutenberg;
        console.log('古腾堡编辑器检测结果:', isGutenberg);
        console.log('当前页面特征:', {
            hasWpData: !!(window.wp && window.wp.data),
            hasBlockEditor: !!document.querySelector('.block-editor'),
            hasSpectra: !!document.querySelector('.uagb-block'),
            hasWpBlocks: !!document.querySelector('[class*="wp-block"]'),
            isPostEdit: window.location.href.includes('post.php')
        });
        
        return isGutenberg;
    }

    observePageChanges() {
        // 监听页面变化，重新扫描元素
        const observer = new MutationObserver(() => {
            // 延迟扫描，避免频繁执行
            clearTimeout(this.scanTimeout);
            this.scanTimeout = setTimeout(() => {
                this.scanForEditableElements();
            }, 1000);
        });

        observer.observe(document.body, {
            childList: true,
            subtree: true
        });
    }

    scanForGutenbergBlocks() {
        this.textBlocks = [];
        
        if (!this.isGutenbergPage) {
            console.log('不是古腾堡编辑器页面');
            return this.textBlocks;
        }

        try {
            // 使用古腾堡官方API获取所有块
            if (window.wp && window.wp.data && window.wp.data.select) {
                const blocks = window.wp.data.select('core/block-editor').getBlocks();
                
                this.textBlocks = this.extractTextBlocks(blocks);
                
                console.log(`发现 ${this.textBlocks.length} 个古腾堡文字块`);
                console.log('块详情:', this.textBlocks.map(block => ({
                    type: block.name,
                    id: block.clientId,
                    content: this.getBlockTextContent(block).substring(0, 50) + '...'
                })));
            } else {
                // 备用方案：直接扫描DOM中的块元素
                console.log('古腾堡API不可用，使用DOM备用方案');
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
        
        // 支持的文字块类型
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
                
                // 递归处理嵌套块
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
        
        // 根据块类型获取文字内容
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
        // DOM备用扫描方案（包含Spectra支持）
        const gutenbergSelectors = [
            // 标准古腾堡块
            '[data-type="core/paragraph"] p',
            '[data-type="core/heading"] h1, [data-type="core/heading"] h2, [data-type="core/heading"] h3',
            '[data-type="core/heading"] h4, [data-type="core/heading"] h5, [data-type="core/heading"] h6',
            '[data-type="core/list"] li',
            '[data-type="core/quote"] p',
            '.wp-block-paragraph',
            '.wp-block-heading',
            '.wp-block-list li',
            '.wp-block-quote p',
            
            // Spectra (Ultimate Addons for Gutenberg) 块 - 完整版
            '.uagb-block p',
            '.uagb-block h1, .uagb-block h2, .uagb-block h3, .uagb-block h4, .uagb-block h5, .uagb-block h6',
            '.wp-block-uagb-advanced-heading',
            '.wp-block-uagb-info-box .uagb-ifb-title',
            '.wp-block-uagb-info-box .uagb-ifb-desc',
            '.wp-block-uagb-call-to-action .uagb-cta-title',
            '.wp-block-uagb-call-to-action .uagb-cta-text',
            
            // UAGB Counter 块 - 特别处理这四个计数器
            '.wp-block-uagb-counter .uagb-counter__title',
            '.uagb-block-e9dc0748 .uagb-counter__title',  // Offices
            '.uagb-block-f2816807 .uagb-counter__title',  // Employees
            '.uagb-block-cfb0b899 .uagb-counter__title',  // Clients
            '.uagb-block-3b56793a .uagb-counter__title',  // Countries
            
            // 按钮相关
            '.uagb-buttons-repeater .uagb-button__link',
            '.wp-block-button .wp-block-button__link',
            '.wp-block-uagb-buttons .uagb-button__link',
            
            // Testimonial/评价相关 - 你提到的具体类名
            '.uagb-tm__desc',
            '.uagb-tm__author-name',
            '.wp-block-uagb-testimonial .uagb-tm__desc',
            '.wp-block-uagb-testimonial .uagb-tm__author-name',
            
            // 通用块选择器
            '[class*="wp-block-"] p',
            '[class*="wp-block-"] h1, [class*="wp-block-"] h2, [class*="wp-block-"] h3',
            '[class*="wp-block-"] h4, [class*="wp-block-"] h5, [class*="wp-block-"] h6',
            '[class*="wp-block-"] span',
            '[class*="wp-block-"] a',
            
            // 通用UAGB选择器 - 捕获所有可能遗漏的
            '[class*="uagb-"] span',
            '[class*="uagb-"] a',
            '[class*="uagb-"] p',
            '[class*="uagb-"] h1, [class*="uagb-"] h2, [class*="uagb-"] h3',
            '[class*="uagb-"] h4, [class*="uagb-"] h5, [class*="uagb-"] h6',
            
            // 超级通用扫描 - 最后的网兜
            '.editor-styles-wrapper p',
            '.editor-styles-wrapper h1, .editor-styles-wrapper h2, .editor-styles-wrapper h3',
            '.editor-styles-wrapper h4, .editor-styles-wrapper h5, .editor-styles-wrapper h6',
            '.editor-styles-wrapper span',
            '.editor-styles-wrapper a'
        ];
        
        const processedElements = new Set(); // 防重复
        
        gutenbergSelectors.forEach(selector => {
            const elements = document.querySelectorAll(selector);
            elements.forEach(element => {
                // 防止同一元素被多次处理
                if (processedElements.has(element)) return;
                processedElements.add(element);
                
                const text = element.textContent.trim();
                if (text.length > 2 && text.length < 500) {
                    const blockElement = element.closest('[data-type]') || element.closest('[class*="wp-block-"]');
                    let blockType = 'unknown';
                    
                    // 智能推断块类型
                    if (blockElement) {
                        blockType = blockElement.getAttribute('data-type') || 
                                   (blockElement.className.match(/wp-block-[\w-]+/) || ['unknown'])[0];
                    } else if (element.className.includes('uagb-')) {
                        blockType = (element.className.match(/uagb-[\w-]+/) || ['uagb-block'])[0];
                    }
                    
                    // 模拟块结构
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
        });
        
        // 特别处理四个特定的Counter块
        this.scanSpecificCounterBlocks();
    }
    
    scanSpecificCounterBlocks() {
        // 定义四个特定Counter块的配置
        const specificCounters = [
            { 
                containerClass: 'uagb-block-e9dc0748',
                title: 'Offices',
                number: '8',
                identifier: 'counter-offices'
            },
            { 
                containerClass: 'uagb-block-f2816807',
                title: 'Employees',
                number: '12K',
                identifier: 'counter-employees'
            },
            { 
                containerClass: 'uagb-block-cfb0b899',
                title: 'Clients',
                number: '350',
                identifier: 'counter-clients'
            },
            { 
                containerClass: 'uagb-block-3b56793a',
                title: 'Countries',
                number: '7',
                identifier: 'counter-countries'
            }
        ];
        
        specificCounters.forEach(counter => {
            // 查找特定的容器
            const container = document.querySelector(`.${counter.containerClass}`);
            if (container) {
                // 查找数字元素
                const numberElement = container.querySelector('.uagb-counter-block-number');
                if (numberElement) {
                    const numberText = numberElement.textContent.trim();
                    console.log(`找到Counter数字: ${counter.title} - ${numberText}`);
                    
                    // 创建数字块
                    const numberBlock = {
                        name: 'uagb/counter-number',
                        clientId: `counter-number-${counter.containerClass}`,
                        attributes: { 
                            content: numberText,
                            counterType: 'number',
                            originalTitle: counter.title
                        },
                        element: numberElement,
                        isDOMBlock: true,
                        isCounterBlock: true,
                        counterIdentifier: `${counter.identifier}-number`
                    };
                    
                    // 检查是否已存在
                    const numberExists = this.textBlocks.some(block => 
                        block.counterIdentifier === `${counter.identifier}-number`
                    );
                    
                    if (!numberExists) {
                        this.textBlocks.push(numberBlock);
                        console.log(`添加Counter数字块: ${counter.title} - ${numberText}`);
                    }
                }
                
                // 查找后缀元素（如K）
                const suffixElement = container.querySelector('.uagb-counter-block-suffix');
                if (suffixElement) {
                    const suffixText = suffixElement.textContent.trim();
                    console.log(`找到Counter后缀: ${counter.title} - ${suffixText}`);
                    
                    // 创建后缀块
                    const suffixBlock = {
                        name: 'uagb/counter-suffix',
                        clientId: `counter-suffix-${counter.containerClass}`,
                        attributes: { 
                            content: suffixText,
                            counterType: 'suffix',
                            originalTitle: counter.title
                        },
                        element: suffixElement,
                        isDOMBlock: true,
                        isCounterBlock: true,
                        counterIdentifier: `${counter.identifier}-suffix`
                    };
                    
                    // 检查是否已存在
                    const suffixExists = this.textBlocks.some(block => 
                        block.counterIdentifier === `${counter.identifier}-suffix`
                    );
                    
                    if (!suffixExists) {
                        this.textBlocks.push(suffixBlock);
                        console.log(`添加Counter后缀块: ${counter.title} - ${suffixText}`);
                    }
                }
                
                // 查找标题元素
                const titleElement = container.querySelector('.uagb-counter__title');
                if (titleElement) {
                    const text = titleElement.textContent.trim();
                    console.log(`找到Counter标题: ${counter.title} - ${text}`);
                    
                    // 创建标题块
                    const mockBlock = {
                        name: 'uagb/counter-title',
                        clientId: `counter-title-${counter.containerClass}`,
                        attributes: { 
                            content: text,
                            counterType: 'title',
                            originalTitle: counter.title
                        },
                        element: titleElement,
                        isDOMBlock: true,
                        isCounterBlock: true,
                        counterIdentifier: `${counter.identifier}-title`
                    };
                    
                    // 检查是否已存在
                    const exists = this.textBlocks.some(block => 
                        block.counterIdentifier === `${counter.identifier}-title`
                    );
                    
                    if (!exists) {
                        this.textBlocks.push(mockBlock);
                        console.log(`添加Counter标题块: ${counter.title}`);
                    }
                }
            }
        });
    }

    shouldSkipElement(element) {
        // 跳过这些不需要的元素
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
                // 通过clientId找到对应的DOM元素
                targetElement = document.querySelector(`[data-block="${block.clientId}"]`);
                if (!targetElement) {
                    // 备用查找方法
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
                badge.style.cssText = `
                    position: absolute;
                    top: -10px;
                    left: -10px;
                    background: #0073aa;
                    color: white;
                    border-radius: 50%;
                    width: 24px;
                    height: 24px;
                    font-size: 12px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    z-index: 99999;
                    font-family: -apple-system, BlinkMacSystemFont, sans-serif;
                    font-weight: 600;
                    box-shadow: 0 2px 8px rgba(0,0,0,0.3);
                `;
                
                const rect = targetElement.getBoundingClientRect();
                badge.style.position = 'fixed';
                badge.style.top = (rect.top + window.scrollY - 10) + 'px';
                badge.style.left = (rect.left + window.scrollX - 10) + 'px';
                
                document.body.appendChild(badge);
            }
        });
    }

    removeHighlights() {
        // 移除古腾堡高亮
        document.querySelectorAll('.gutenberg-text-replacer-highlight').forEach(element => {
            element.classList.remove('gutenberg-text-replacer-highlight');
            element.removeAttribute('data-replacer-index');
        });
        document.querySelectorAll('.gutenberg-text-replacer-badge').forEach(badge => {
            badge.remove();
        });
        
        // 兼容移除旧的Elementor高亮（如果存在）
        document.querySelectorAll('.elementor-text-replacer-highlight').forEach(element => {
            element.classList.remove('elementor-text-replacer-highlight');
            element.removeAttribute('data-replacer-index');
        });
        document.querySelectorAll('.elementor-text-replacer-badge').forEach(badge => {
            badge.remove();
        });
    }

    replaceText(rules) {
        if (!Array.isArray(rules)) return;
        
        this.replacementRules = rules;
        let totalReplacements = 0;

        this.scanForEditableElements();

        this.editableElements.forEach(element => {
            let currentText = element.textContent;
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
                this.updateElementContent(element, currentText);
            }
        });

        return totalReplacements;
    }

    updateBlockContent(block, newText) {
        console.log('更新古腾堡块内容:', block.name, newText.substring(0, 50));
        
        try {
            if (block.isDOMBlock) {
                // DOM模拟块的处理
                return this.updateDOMBlock(block, newText);
            } else {
                // 使用古腾堡官方API更新块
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

            // 根据块类型设置正确的属性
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

            // 更新块属性
            blockEditor.updateBlockAttributes(block.clientId, attributes);
            
            console.log(`成功更新古腾堡块 ${block.clientId}`);
            return true;

        } catch (error) {
            console.warn('古腾堡API更新失败:', error);
            return false;
        }
    }

    updateDOMBlock(block, newText) {
        try {
            if (block.element) {
                // 直接更新DOM元素
                if (block.element.innerHTML !== undefined) {
                    block.element.innerHTML = newText;
                } else {
                    block.element.textContent = newText;
                }
                
                // 触发DOM事件
                this.triggerDOMEvents(block.element);
                
                console.log('成功更新DOM块');
                return true;
            }
            return false;
        } catch (error) {
            console.warn('DOM块更新失败:', error);
            return false;
        }
    }

    triggerDOMEvents(element) {
        // 触发各种DOM事件来通知编辑器内容已更改
        const events = ['input', 'change', 'blur', 'keyup'];
        
        events.forEach(eventType => {
            try {
                const event = new Event(eventType, {
                    bubbles: true,
                    cancelable: true
                });
                element.dispatchEvent(event);
            } catch (e) {
                console.warn(`触发事件失败: ${eventType}`, e);
            }
        });
    }

    updateElementorModel(element, newText) {
        try {
            // 查找元素对应的Elementor Widget
            const widget = element.closest('.elementor-element');
            if (!widget) return false;
            
            const elementId = widget.getAttribute('data-id');
            console.log('找到Elementor元素ID:', elementId);
            
            // 尝试获取Elementor的数据模型
            if (window.elementor && window.elementor.elements) {
                const elementModel = this.findElementModel(elementId);
                if (elementModel) {
                    console.log('找到元素模型:', elementModel);
                    return this.updateModelData(elementModel, element, newText);
                }
            }
            
            return false;
            
        } catch (e) {
            console.warn('更新Elementor模型失败:', e);
            return false;
        }
    }

    findElementModel(elementId) {
        try {
            // 方法1: 通过elementor.elements查找
            if (window.elementor && window.elementor.elements) {
                const model = window.elementor.elements.findRecursive(model => model.id === elementId);
                if (model) return model;
            }
            
            // 方法2: 通过getContainer查找
            if (window.elementor && window.elementor.getContainer) {
                const container = window.elementor.getContainer(elementId);
                if (container && container.model) return container.model;
            }
            
            // 方法3: 遍历所有models
            if (window.elementorFrontend && window.elementorFrontend.elementsHandler) {
                const handlers = window.elementorFrontend.elementsHandler.elementsHandlers;
                for (let handler of handlers.values()) {
                    if (handler.model && handler.model.id === elementId) {
                        return handler.model;
                    }
                }
            }
            
            return null;
            
        } catch (e) {
            console.warn('查找元素模型失败:', e);
            return null;
        }
    }

    updateModelData(model, element, newText) {
        try {
            // 根据元素类型更新不同的设置
            const widgetType = model.get('widgetType') || model.get('elType');
            console.log('Widget类型:', widgetType);
            
            let updated = false;
            
            // 根据不同的widget类型更新相应的设置
            switch (widgetType) {
                case 'heading':
                    model.setSetting('title', newText);
                    updated = true;
                    break;
                    
                case 'text-editor':
                    model.setSetting('editor', newText);
                    updated = true;
                    break;
                    
                case 'button':
                    model.setSetting('text', newText);
                    updated = true;
                    break;
                    
                case 'image-box':
                    // 根据元素的类名判断是标题还是描述
                    if (element.classList.contains('elementor-image-box-title')) {
                        model.setSetting('title_text', newText);
                    } else if (element.classList.contains('elementor-image-box-description')) {
                        model.setSetting('description_text', newText);
                    }
                    updated = true;
                    break;
                    
                default:
                    // 尝试通用的文字设置
                    const commonSettings = ['title', 'text', 'editor', 'content'];
                    for (let setting of commonSettings) {
                        if (model.getSetting(setting) !== undefined) {
                            model.setSetting(setting, newText);
                            updated = true;
                            break;
                        }
                    }
            }
            
            if (updated) {
                // 触发模型变更事件
                model.trigger('change');
                
                // 重新渲染元素
                if (window.elementor && window.elementor.getPreviewView) {
                    const previewView = window.elementor.getPreviewView();
                    if (previewView && previewView.addChildModel) {
                        previewView.renderElement(model);
                    }
                }
                
                console.log('成功更新模型数据');
                return true;
            }
            
            return false;
            
        } catch (e) {
            console.warn('更新模型数据失败:', e);
            return false;
        }
    }

    triggerElementorEvents(element) {
        // 触发各种可能被Elementor监听的事件
        const events = ['input', 'change', 'blur', 'keyup', 'keydown', 'paste', 'textInput'];
        
        events.forEach(eventType => {
            try {
                const event = new Event(eventType, {
                    bubbles: true,
                    cancelable: true
                });
                element.dispatchEvent(event);
            } catch (e) {
                console.warn(`触发事件失败: ${eventType}`, e);
            }
        });
        
        // 特别针对contenteditable元素
        if (element.contentEditable === 'true' || element.hasAttribute('contenteditable')) {
            try {
                const inputEvent = new InputEvent('input', {
                    bubbles: true,
                    cancelable: true,
                    inputType: 'insertText'
                });
                element.dispatchEvent(inputEvent);
            } catch (e) {
                console.warn('触发InputEvent失败', e);
            }
        }
    }

    notifyElementorChange(element) {
        try {
            // 尝试访问Elementor的全局对象
            if (window.elementor && window.elementor.channels) {
                console.log('尝试通过Elementor API通知变更');
                window.elementor.channels.editor.trigger('change');
            }
            
            if (window.elementorFrontend && window.elementorFrontend.hooks) {
                window.elementorFrontend.hooks.doAction('frontend/element_ready/widget');
            }
            
            // 查找父级Elementor widget并触发更新
            const widget = element.closest('.elementor-widget');
            if (widget) {
                const widgetType = widget.getAttribute('data-widget_type');
                if (widgetType && window.elementorFrontend) {
                    window.elementorFrontend.hooks.doAction(`frontend/element_ready/${widgetType}`, widget);
                }
            }
            
        } catch (e) {
            console.warn('调用Elementor API失败', e);
        }
    }

    forceElementorUpdate() {
        try {
            // 尝试触发Elementor的全局更新
            if (window.elementor) {
                // 标记页面已修改
                if (window.elementor.saver) {
                    window.elementor.saver.setFlagEditorChange(true);
                }
                
                // 触发历史记录
                if (window.elementor.history) {
                    window.elementor.history.addChange();
                }
                
                // 触发内容变更事件
                if (window.elementor.channels && window.elementor.channels.data) {
                    window.elementor.channels.data.trigger('change');
                }
            }
            
            // 触发窗口resize事件，有时能帮助刷新编辑器状态
            window.dispatchEvent(new Event('resize'));
            
        } catch (e) {
            console.warn('强制Elementor更新失败', e);
        }
        
        // 延迟执行额外的更新尝试
        setTimeout(() => {
            try {
                if (window.jQuery && window.jQuery(document).trigger) {
                    window.jQuery(document).trigger('elementor/render/complete');
                }
            } catch (e) {
                console.warn('延迟更新失败', e);
            }
        }, 500);
    }

    activateElementorSaveButton() {
        console.log('尝试激活Elementor保存按钮');
        
        try {
            // 方法1: 直接修改按钮状态
            const saveBtn = document.querySelector('#elementor-panel-footer-publish .elementor-button');
            const updateBtn = document.querySelector('#elementor-panel-footer-saver-publish');
            
            [saveBtn, updateBtn].forEach(btn => {
                if (btn) {
                    btn.classList.remove('elementor-disabled', 'elementor-button-state');
                    btn.removeAttribute('disabled');
                    btn.style.opacity = '1';
                    btn.style.pointerEvents = 'auto';
                    console.log('直接激活保存按钮');
                }
            });
            
            // 方法2: 修改Elementor的保存状态
            if (window.elementor && window.elementor.saver) {
                window.elementor.saver.isEditorChanged = true;
                window.elementor.saver.setFlagEditorChange(true);
                
                // 强制更新按钮状态
                if (window.elementor.saver.publish) {
                    window.elementor.saver.publish.isChanged = true;
                }
                
                console.log('修改Elementor保存状态');
            }
            
            // 方法3: 触发Elementor内部事件
            if (window.elementor && window.elementor.channels) {
                window.elementor.channels.editor.trigger('change');
                window.elementor.channels.dataEditMode.trigger('switch');
                console.log('触发Elementor内部事件');
            }
            
            // 方法4: 模拟键盘输入来触发变更检测
            setTimeout(() => {
                this.simulateUserInput();
            }, 200);
            
        } catch (e) {
            console.warn('激活保存按钮失败:', e);
        }
    }

    simulateUserInput() {
        try {
            // 在预览区域模拟一个微小的变更
            const previewFrame = document.querySelector('#elementor-preview-iframe');
            const doc = previewFrame?.contentDocument || document;
            
            // 找一个文字元素，模拟微小变更
            const firstElement = doc.querySelector('.elementor-element p, .elementor-element h1, .elementor-element span');
            if (firstElement) {
                // 先保存原始内容
                const original = firstElement.textContent;
                
                // 添加一个空格然后立即移除（触发变更但不改变内容）
                firstElement.textContent = original + ' ';
                
                // 触发输入事件
                const inputEvent = new InputEvent('input', {
                    bubbles: true,
                    cancelable: true,
                    inputType: 'insertText',
                    data: ' '
                });
                firstElement.dispatchEvent(inputEvent);
                
                // 立即恢复原始内容
                setTimeout(() => {
                    firstElement.textContent = original;
                    const deleteEvent = new InputEvent('input', {
                        bubbles: true,
                        cancelable: true,
                        inputType: 'deleteContentBackward'
                    });
                    firstElement.dispatchEvent(deleteEvent);
                }, 50);
                
                console.log('模拟用户输入完成');
            }
            
        } catch (e) {
            console.warn('模拟用户输入失败:', e);
        }
    }

    async smartReplace(siteTitle, siteDescription, keywords, apiKey, claudeModel = 'claude-3-5-sonnet-20241022') {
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

            // 触发古腾堡编辑器的保存状态更新
            this.triggerGutenbergSaveState();

            return { success: true, replacements: totalReplacements };
        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    triggerGutenbergSaveState() {
        try {
            // 触发古腾堡编辑器的保存状态检查
            if (window.wp && window.wp.data && window.wp.data.dispatch) {
                const coreEditor = window.wp.data.dispatch('core/editor');
                if (coreEditor && coreEditor.editPost) {
                    // 标记文章为已修改状态
                    coreEditor.editPost({ status: 'draft' });
                    
                    // 触发自动保存检查
                    const coreEditorSelect = window.wp.data.select('core/editor');
                    if (coreEditorSelect && coreEditorSelect.isEditedPostDirty && !coreEditorSelect.isEditedPostDirty()) {
                        // 如果编辑器没有检测到变更，手动触发
                        coreEditor.editPost({ title: coreEditorSelect.getEditedPostAttribute('title') });
                    }
                }
                
                console.log('已触发古腾堡保存状态更新');
            }
        } catch (error) {
            console.warn('触发保存状态失败:', error);
        }
    }

    async generateContent(blocks, siteTitle, siteDescription, keywords, apiKey, claudeModel = 'claude-3-5-sonnet-20241022') {
        const keywordArray = keywords.split(',').map(k => k.trim()).filter(k => k);
        
        // 计算当前总字数
        const currentTotal = blocks.reduce((sum, block) => {
            const content = this.getBlockTextContent(block);
            return sum + (content ? content.split(' ').length : 0);
        }, 0);

        // 确定目标总字数：确保至少800字，如果当前少于800则扩展到1000字
        let targetTotal = Math.max(800, currentTotal);
        if (currentTotal < 800) {
            targetTotal = 1000;
        }
        
        // 计算关键词密度
        const keywordDensity = Math.max(2, Math.round(targetTotal * 0.02)); // 2% 关键词密度

        console.log(`内容生成目标: 当前${currentTotal}字 → 目标${targetTotal}字，关键词密度${keywordDensity}次`);

        const prompt = `你是一个专业的SEO内容创作专家。请为以下WordPress网站生成优质的文字内容。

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

        // 通过background script调用API避免CORS问题
        let response;
        try {
            response = await chrome.runtime.sendMessage({
                action: 'callClaudeAPI',
                apiKey: apiKey,
                prompt: prompt,
                model: claudeModel
            });
        } catch (error) {
            if (error.message.includes('Extension context invalidated')) {
                throw new Error('插件需要重新加载，请刷新页面后重试');
            }
            throw error;
        }

        if (!response || !response.success) {
            throw new Error(`API调用失败: ${response?.error || '未知错误'}`);
        }

        let content = response.content;
        
        // 清理内容：移除可能的解释文字
        const cleanLines = content.split('\n').filter(line => {
            const trimmed = line.trim();
            // 跳过明显是解释性的文字
            if (trimmed.includes('开始生成') || 
                trimmed.includes('每个元素') || 
                trimmed.includes('分割符') ||
                trimmed.includes('以下是') ||
                trimmed.includes('为您生成') ||
                trimmed.length < 3) {
                return false;
            }
            return true;
        });
        
        content = cleanLines.join('\n');
        
        // 分割内容
        const parts = content.split('|||').map(text => {
            let cleaned = text.trim();
            
            // 移除开头的序号（如 "1. ", "2. ", "1、", "2、", "1) ", "2) "等）
            cleaned = cleaned.replace(/^[\d]+[\.\、\)\]\：\:]\s*/, '');
            
            // 移除可能的markdown标记
            cleaned = cleaned.replace(/^[\*\-\+]\s+/, '');
            
            // 移除可能的引号
            cleaned = cleaned.replace(/^["'`]|["'`]$/g, '');
            
            return cleaned.trim();
        }).filter(text => text.length > 2);
        
        console.log('第一次生成的内容块:', parts);
        
        // 第二步：让AI优化内容，确保关键词密度和内容质量
        console.log('开始第二步优化...');
        
        const optimizePrompt = `你是一个专业的SEO优化专家。请优化以下内容，使其更符合SEO要求。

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

        try {
            const optimizeResponse = await chrome.runtime.sendMessage({
                action: 'callClaudeAPI',
                apiKey: apiKey,
                prompt: optimizePrompt,
                model: claudeModel
            });
            
            if (optimizeResponse && optimizeResponse.success) {
                let optimizedContent = optimizeResponse.content;
                
                // 清理优化后的内容
                const optimizedLines = optimizedContent.split('\n').filter(line => {
                    const trimmed = line.trim();
                    if (trimmed.includes('开始生成') || 
                        trimmed.includes('优化后') ||
                        trimmed.includes('以下是') ||
                        trimmed.length < 3) {
                        return false;
                    }
                    return true;
                });
                
                optimizedContent = optimizedLines.join('\n');
                
                // 分割优化后的内容
                const optimizedParts = optimizedContent.split('|||').map(text => {
                    let cleaned = text.trim();
                    // 移除序号
                    cleaned = cleaned.replace(/^[\d]+[\.\、\)\]\：\:]\s*/, '');
                    // 移除markdown标记
                    cleaned = cleaned.replace(/^[\*\-\+]\s+/, '');
                    // 移除引号
                    cleaned = cleaned.replace(/^["'`]|["'`]$/g, '');
                    
                    // 手动过滤敏感词（作为最后的保障）
                    const blacklist = ['培训', '学院', '报告', '课程', '教育', '学习', '教学', '授课'];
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
                    
                    blacklist.forEach(word => {
                        if (cleaned.includes(word)) {
                            cleaned = cleaned.replace(new RegExp(word, 'g'), replacements[word] || '服务');
                        }
                    });
                    
                    return cleaned.trim();
                }).filter(text => text.length > 2);
                
                // 如果优化后的数量匹配，使用优化版本
                if (optimizedParts.length === parts.length) {
                    console.log('使用优化后的内容:', optimizedParts);
                    return optimizedParts;
                } else {
                    console.log('优化后数量不匹配，使用原内容');
                }
            }
        } catch (error) {
            console.warn('内容优化失败，使用原始内容:', error);
        }
        
        // 第三步：仅修复机械组合问题
        console.log('开始第三步：修复机械组合问题...');
        
        const fixMechanicalPrompt = `请检查并修复内容中的机械组合问题。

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

        try {
            const fixResponse = await chrome.runtime.sendMessage({
                action: 'callClaudeAPI',
                apiKey: apiKey,
                prompt: fixMechanicalPrompt,
                model: claudeModel
            });
            
            if (fixResponse && fixResponse.success) {
                let fixedContent = fixResponse.content;
                
                // 分割内容
                const fixedParts = fixedContent.split('|||').map(text => {
                    let cleaned = text.trim();
                    // 移除序号
                    cleaned = cleaned.replace(/^[\d]+[\.\、\)\]\：\:]\s*/, '');
                    return cleaned.trim();
                }).filter(text => text.length > 2);
                
                if (fixedParts.length === parts.length) {
                    console.log('机械组合修复成功:', fixedParts);
                    return fixedParts;
                }
            }
        } catch (error) {
            console.warn('修复机械组合失败，使用原内容:', error);
        }
        
        console.log('最终内容块:', parts);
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

    generateSelector(element) {
        if (element.id) return '#' + element.id;
        
        let selector = element.tagName.toLowerCase();
        if (element.className) {
            const classes = element.className.split(' ').filter(c => c && !c.includes('highlight') && !c.includes('replaced'));
            if (classes.length > 0) {
                selector += '.' + classes.slice(0, 2).join('.');
            }
        }
        return selector;
    }

    createFloatingButton() {
        if (document.getElementById('elementor-text-replacer-btn')) return;

        const button = document.createElement('div');
        button.id = 'elementor-text-replacer-btn';
        button.innerHTML = '文字替换';
        button.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            background: #3498db;
            color: white;
            padding: 10px 15px;
            border-radius: 5px;
            cursor: pointer;
            z-index: 999999;
            font-family: Arial, sans-serif;
            font-size: 14px;
            box-shadow: 0 2px 10px rgba(0,0,0,0.2);
            transition: all 0.3s ease;
        `;

        button.addEventListener('click', () => {
            chrome.runtime.sendMessage({action: 'openPopup'});
        });

        button.addEventListener('mouseenter', () => {
            button.style.background = '#2980b9';
            button.style.transform = 'scale(1.05)';
        });

        button.addEventListener('mouseleave', () => {
            button.style.background = '#3498db';
            button.style.transform = 'scale(1)';
        });

        document.body.appendChild(button);
    }

    async checkConnection() {
        try {
            await chrome.runtime.sendMessage({action: 'ping'});
            return true;
        } catch (error) {
            console.error('插件连接检查失败:', error);
            return false;
        }
    }

    setupMessageListener() {
        chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
            switch(request.action) {
                case 'scanElements':
                    const texts = this.getEditableTexts();
                    sendResponse({success: true, texts: texts, count: texts.length});
                    break;

                case 'highlightElements':
                    this.highlightGutenbergBlocks();
                    sendResponse({success: true});
                    break;

                case 'removeHighlights':
                    this.removeHighlights();
                    sendResponse({success: true});
                    break;

                case 'replaceText':
                    const replacements = this.replaceText(request.rules);
                    sendResponse({success: true, replacements: replacements});
                    break;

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

                // 保持向后兼容
                case 'checkElementor':
                    sendResponse({isElementor: false, isGutenberg: this.isGutenbergPage});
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