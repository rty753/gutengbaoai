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
            default:
                result = { success: false, error: 'Unknown bridge action: ' + data.action };
        }

        window.dispatchEvent(new CustomEvent('GTR_BRIDGE_RESPONSE', {
            detail: JSON.stringify({ id: data.id, result: result })
        }));
    });
})();
