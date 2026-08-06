// Elementor 桥接脚本 — 运行在页面主环境（MAIN world）
// content.js 运行在隔离环境，无法访问 window.elementor / $e，
// 因此通过 CustomEvent 与本脚本通信，由本脚本调用 Elementor 编辑器 API。
(function () {
    'use strict';

    // 各官方 widget 中属于纯文本/富文本的设置项
    const WIDGET_TEXT_SETTINGS = {
        'heading': ['title'],
        'text-editor': ['editor'],
        'button': ['text'],
        'icon-box': ['title_text', 'description_text'],
        'image-box': ['title_text', 'description_text'],
        'testimonial': ['testimonial_content', 'testimonial_name', 'testimonial_job'],
        'counter': ['title'],
        'call-to-action': ['title', 'description', 'button'],
        'flip-box': ['title_text_a', 'description_text_a', 'title_text_b', 'description_text_b', 'button_text'],
        'alert': ['alert_title', 'alert_description'],
        'blockquote': ['blockquote_content', 'author_name'],
        'animated-headline': ['before_text', 'highlighted_text', 'after_text'],
        'price-table': ['heading', 'sub_heading', 'period', 'button_text', 'footer_additional_info'],
        'progress': ['title', 'inner_text']
    };

    // repeater（可重复列表）类设置项
    const REPEATER_TEXT_SETTINGS = {
        'icon-list': [{ key: 'icon_list', fields: ['text'] }],
        'accordion': [{ key: 'tabs', fields: ['tab_title', 'tab_content'] }],
        'toggle': [{ key: 'tabs', fields: ['tab_title', 'tab_content'] }],
        'tabs': [{ key: 'tabs', fields: ['tab_title', 'tab_content'] }],
        'price-list': [{ key: 'price_list', fields: ['title', 'item_description'] }],
        'price-table': [{ key: 'features_list', fields: ['item_text'] }],
        'testimonial-carousel': [{ key: 'slides', fields: ['content', 'name', 'title'] }],
        'slides': [{ key: 'slides', fields: ['heading', 'description', 'button_text'] }]
    };

    // 未收录的第三方 widget（如 uael-infobox 等）按字段名后缀 + 值特征智能识别：
    // 凡是以文本类词结尾的设置项（infobox_title / infobox_description / infobox_button_text 等）
    // 且值看起来是人类可读文本的，都视为可替换文字。
    const TEXT_KEY_SUFFIX = /(text|title|description|content|editor|caption|label|heading|subtitle|message|quote|name|prefix|suffix|button)s?$/i;

    function looksLikeText(value) {
        if (typeof value !== 'string') return false;
        const v = value.trim();
        if (v.length < 2 || v.length > 2000) return false;
        if (v.indexOf('://') !== -1 || v.charAt(0) === '/' || v.charAt(0) === '#') return false;
        // 纯小写 slug（left / h2 / fa-star / yes 等选项值）不算文本
        if (/^[a-z0-9_-]+$/.test(v)) return false;
        return true;
    }

    function isGenericTextKey(key) {
        return key.charAt(0) !== '_' && TEXT_KEY_SUFFIX.test(key);
    }

    function collectGenericSettings(el, out) {
        const settings = el.settings || {};
        Object.keys(settings).forEach(function (key) {
            if (key.charAt(0) === '_') return;
            const value = settings[key];

            // 第三方 repeater：数组项为带 _id 的对象
            if (Array.isArray(value)) {
                value.forEach(function (item, index) {
                    if (!item || typeof item !== 'object') return;
                    Object.keys(item).forEach(function (field) {
                        if (!isGenericTextKey(field) || !looksLikeText(item[field])) return;
                        out.push({
                            elementId: el.id,
                            widgetType: el.widgetType,
                            settingKey: field,
                            repeater: { key: key, index: index, itemId: item._id || null },
                            text: item[field]
                        });
                    });
                });
                return;
            }

            if (!isGenericTextKey(key) || !looksLikeText(value)) return;
            pushSetting(out, el, key, null, value);
        });
    }

    function isReady() {
        return !!(window.elementor && window.elementor.elements);
    }

    function pushSetting(out, el, settingKey, repeater, value) {
        if (typeof value === 'string' && value.trim().length > 0) {
            out.push({
                elementId: el.id,
                widgetType: el.widgetType || el.elType,
                settingKey: settingKey,
                repeater: repeater,
                text: value
            });
        }
    }

    function collectFromElement(el, out) {
        if (el.elType === 'widget') {
            const settings = el.settings || {};
            const keys = WIDGET_TEXT_SETTINGS[el.widgetType];

            if (keys) {
                keys.forEach(function (key) {
                    pushSetting(out, el, key, null, settings[key]);
                });
            } else if (!REPEATER_TEXT_SETTINGS[el.widgetType]) {
                collectGenericSettings(el, out);
            }

            const repeaters = REPEATER_TEXT_SETTINGS[el.widgetType];
            if (repeaters) {
                repeaters.forEach(function (rep) {
                    const items = settings[rep.key];
                    if (!Array.isArray(items)) return;
                    items.forEach(function (item, index) {
                        rep.fields.forEach(function (field) {
                            pushSetting(out, el, field, {
                                key: rep.key,
                                index: index,
                                itemId: item._id || null
                            }, item[field]);
                        });
                    });
                });
            }
        }

        (el.elements || []).forEach(function (child) {
            collectFromElement(child, out);
        });
    }

    function scan() {
        if (!isReady()) {
            return { success: false, error: 'Elementor 编辑器尚未加载完成' };
        }
        try {
            const tree = window.elementor.elements.toJSON();
            const out = [];
            tree.forEach(function (el) {
                collectFromElement(el, out);
            });
            return { success: true, items: out };
        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    function findModelById(collection, id) {
        if (!collection || !collection.models) return null;
        for (let i = 0; i < collection.models.length; i++) {
            const model = collection.models[i];
            if (model.get('id') === id) return model;
            const found = findModelById(model.get('elements'), id);
            if (found) return found;
        }
        return null;
    }

    function toPlainArray(value) {
        if (!value) return [];
        if (value.toJSON) return value.toJSON();
        return JSON.parse(JSON.stringify(value));
    }

    function update(meta, value) {
        if (!isReady()) {
            return { success: false, error: 'Elementor 编辑器尚未加载完成' };
        }
        try {
            // 现代版本（3.x+）：$e 命令会自动重新渲染并标记文档为未保存
            if (window.$e && window.$e.run && window.elementor.getContainer) {
                const container = window.elementor.getContainer(meta.elementId);
                if (container) {
                    const settings = {};
                    if (meta.repeater) {
                        const items = toPlainArray(container.settings.get(meta.repeater.key));
                        if (!items[meta.repeater.index]) {
                            return { success: false, error: '未找到对应的列表项' };
                        }
                        items[meta.repeater.index][meta.settingKey] = value;
                        settings[meta.repeater.key] = items;
                    } else {
                        settings[meta.settingKey] = value;
                    }
                    window.$e.run('document/elements/settings', {
                        container: container,
                        settings: settings
                    });
                    return { success: true };
                }
            }

            // 旧版本回退：直接操作 Backbone 模型
            const model = findModelById(window.elementor.elements, meta.elementId);
            if (!model) {
                return { success: false, error: '未找到元素 ' + meta.elementId };
            }
            const settingsModel = model.get('settings');
            if (meta.repeater) {
                const repeaterCollection = settingsModel.get(meta.repeater.key);
                const item = repeaterCollection && repeaterCollection.at ?
                    repeaterCollection.at(meta.repeater.index) : null;
                if (!item) {
                    return { success: false, error: '未找到对应的列表项' };
                }
                item.set(meta.settingKey, value);
            } else if (settingsModel.setExternalChange) {
                settingsModel.setExternalChange(meta.settingKey, value);
            } else {
                settingsModel.set(meta.settingKey, value);
            }
            if (window.elementor.saver && window.elementor.saver.setFlagEditorChange) {
                window.elementor.saver.setFlagEditorChange(true);
            }
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    // ========== 图片扫描 ==========

    // Elementor 图片控件的值形如 { url, id, size?, alt? }；链接控件没有 id 字段，可区分
    const IMAGE_KEY_PATTERN = /(image|img|photo|logo|bg)/i;

    function isImageObject(v) {
        return !!v && typeof v === 'object' && !Array.isArray(v) &&
            Object.prototype.hasOwnProperty.call(v, 'url') &&
            Object.prototype.hasOwnProperty.call(v, 'id') &&
            typeof v.url === 'string' && v.url.trim() !== '';
    }

    function collectImages(el, out) {
        const settings = el.settings || {};

        // 图片可能挂在 widget 上，也可能是 section/column/container 的背景；
        // _background_image 等下划线开头的高级设置也是真实图片位，不跳过
        Object.keys(settings).forEach(function (key) {
            const value = settings[key];
            if (isImageObject(value) && IMAGE_KEY_PATTERN.test(key)) {
                out.push({
                    elementId: el.id,
                    elType: el.elType,
                    widgetType: el.widgetType || el.elType,
                    settingKey: key,
                    repeater: null,
                    url: value.url
                });
            } else if (Array.isArray(value)) {
                value.forEach(function (item, index) {
                    if (!item || typeof item !== 'object') return;
                    Object.keys(item).forEach(function (field) {
                        const v = item[field];
                        if (isImageObject(v) && IMAGE_KEY_PATTERN.test(field)) {
                            out.push({
                                elementId: el.id,
                                elType: el.elType,
                                widgetType: el.widgetType || el.elType,
                                settingKey: field,
                                repeater: { key: key, index: index, itemId: item._id || null },
                                url: v.url
                            });
                        }
                    });
                });
            }
        });

        (el.elements || []).forEach(function (child) {
            collectImages(child, out);
        });
    }

    function scanImages() {
        if (!isReady()) {
            return { success: false, error: 'Elementor 编辑器尚未加载完成' };
        }
        try {
            const tree = window.elementor.elements.toJSON();
            const out = [];
            tree.forEach(function (el) {
                collectImages(el, out);
            });
            return { success: true, items: out };
        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    // ========== 媒体库上传凭证 ==========

    // 编辑器页面加载了 wp.media，其 plupload 配置里带媒体上传 nonce；
    // REST nonce（用于设置图片 alt）不一定存在，尽力获取
    function getUploadConfig() {
        let nonce = null;
        let restNonce = null;
        try {
            nonce = window._wpPluploadSettings &&
                window._wpPluploadSettings.defaults &&
                window._wpPluploadSettings.defaults.multipart_params &&
                window._wpPluploadSettings.defaults.multipart_params._wpnonce;
        } catch (e) { /* 静默 */ }
        try {
            restNonce = (window.wpApiSettings && window.wpApiSettings.nonce) || null;
        } catch (e) { /* 静默 */ }

        if (!nonce) {
            return { success: false, error: '未找到媒体上传凭证，请确认已登录 WordPress 后台' };
        }
        return { success: true, nonce: nonce, restNonce: restNonce };
    }

    // ========== 按钮链接替换 ==========

    // Elementor 链接控件的值形如 { url: '', is_external: '', nofollow: '', ... }
    function isLinkObject(v) {
        return !!v && typeof v === 'object' && !Array.isArray(v) &&
            Object.prototype.hasOwnProperty.call(v, 'url');
    }

    // 按钮类：button widget 本体，或字段名含 button/btn/cta；
    // 其他链接控件仅在已有非空 url（含 "#" 占位）时才替换，避免给无链接的标题等强加链接
    function shouldReplaceLink(widgetType, key, value) {
        if (widgetType === 'button') return true;
        if (/(button|btn|cta)/i.test(key)) return true;
        return !!(value.url && String(value.url).trim() !== '');
    }

    function collectLinkJobs(el, jobs) {
        if (el.elType === 'widget') {
            const settings = el.settings || {};

            Object.keys(settings).forEach(function (key) {
                if (key.charAt(0) === '_' || !/link/i.test(key)) return;
                const value = settings[key];
                if (isLinkObject(value) && shouldReplaceLink(el.widgetType, key, value)) {
                    jobs.push({
                        meta: { elementId: el.id, settingKey: key, repeater: null },
                        current: value
                    });
                }
            });

            // repeater 项内的链接（icon-list / slides 等）
            Object.keys(settings).forEach(function (key) {
                const value = settings[key];
                if (!Array.isArray(value)) return;
                value.forEach(function (item, index) {
                    if (!item || typeof item !== 'object') return;
                    Object.keys(item).forEach(function (field) {
                        if (field.charAt(0) === '_' || !/link/i.test(field)) return;
                        const v = item[field];
                        if (isLinkObject(v) && shouldReplaceLink(el.widgetType, field, v)) {
                            jobs.push({
                                meta: {
                                    elementId: el.id,
                                    settingKey: field,
                                    repeater: { key: key, index: index, itemId: item._id || null }
                                },
                                current: v
                            });
                        }
                    });
                });
            });
        }

        (el.elements || []).forEach(function (child) {
            collectLinkJobs(child, jobs);
        });
    }

    function replaceElementorLinks(urls) {
        const tree = window.elementor.elements.toJSON();
        const jobs = [];
        tree.forEach(function (el) {
            collectLinkJobs(el, jobs);
        });

        let replaced = 0;
        const errors = [];
        jobs.forEach(function (job, i) {
            const url = urls[i % urls.length];
            const newValue = Object.assign({}, job.current, { url: url });
            const result = update(job.meta, newValue);
            if (result.success) {
                replaced++;
            } else {
                errors.push(result.error);
            }
        });

        return { success: true, replaced: replaced, totalFound: jobs.length, errors: errors.slice(0, 3) };
    }

    function replaceGutenbergLinks(urls) {
        try {
            const select = window.wp.data.select('core/block-editor');
            const dispatch = window.wp.data.dispatch('core/block-editor');
            if (!select || !dispatch || !dispatch.updateBlockAttributes) {
                return { success: false, error: '块编辑器API不可用' };
            }

            const targets = [];
            (function walk(blocks) {
                blocks.forEach(function (b) {
                    if (b.name === 'core/button') targets.push(b);
                    if (b.innerBlocks && b.innerBlocks.length) walk(b.innerBlocks);
                });
            })(select.getBlocks());

            targets.forEach(function (b, i) {
                dispatch.updateBlockAttributes(b.clientId, { url: urls[i % urls.length] });
            });

            return { success: true, replaced: targets.length, totalFound: targets.length };
        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    function replaceLinks(urls) {
        if (!Array.isArray(urls) || urls.length === 0) {
            return { success: false, error: '未提供链接' };
        }
        if (isReady()) {
            return replaceElementorLinks(urls);
        }
        if (window.wp && window.wp.data) {
            return replaceGutenbergLinks(urls);
        }
        return { success: false, error: '编辑器尚未加载完成' };
    }

    window.addEventListener('GTR_BRIDGE_REQUEST', function (event) {
        let data;
        try {
            data = JSON.parse(event.detail);
        } catch (e) {
            return;
        }
        if (!data || !data.id) return;

        let result;
        switch (data.action) {
            case 'check':
                result = { success: true, ready: isReady() };
                break;
            case 'scan':
                result = scan();
                break;
            case 'update':
                result = update(data.payload.meta, data.payload.value);
                break;
            case 'replaceLinks':
                result = replaceLinks(data.payload.urls);
                break;
            case 'scanImages':
                result = scanImages();
                break;
            case 'getUploadConfig':
                result = getUploadConfig();
                break;
            default:
                result = { success: false, error: 'Unknown bridge action: ' + data.action };
        }

        window.dispatchEvent(new CustomEvent('GTR_BRIDGE_RESPONSE', {
            detail: JSON.stringify({ id: data.id, result: result })
        }));
    });
})();
