// Runs inside an isolated JavaScript world. The word list is data only.
export function installTranslations(dictionary, initialLanguage = "zh") {
  const key = "__localAntigravityChinese";
  if (!document.body) return false;
  globalThis[key]?.restore();

  const labels = new Map(Object.entries(dictionary));
  const greetings = [
    [/^Welcome back, (.+?)\. Where should we pick up\?$/u, name => `欢迎回来，${name}。我们从哪里继续？`],
    [/^Good to see you, (.+?)\. What's next\?$/u, name => `很高兴见到你，${name}。接下来做什么？`],
    [/^Hi (.+?), what can we get done today\?$/u, name => `你好，${name}，今天想完成什么？`],
    [/^Hey (.+?), what should we build today\?$/u, name => `嗨，${name}，今天想构建什么？`],
  ];
  const composerHint = "Ask anything, @ to mention, / for actions";
  const control = [
    "button", "a", "label", "summary", "input[placeholder]", "textarea[placeholder]",
    "[role=button]", "[role=link]", "[role=tab]", "[role=option]",
    "[role=menuitem]", "[role=menuitemcheckbox]", "[role=menuitemradio]",
    "[aria-label]", "[title]", "[placeholder]",
  ].join(",");
  const headings = "h1,h2,h3,[role=heading]";
  const chrome = [
    "nav", "header", "aside", "dialog", "[role=navigation]", "[role=dialog]", "[role=menu]",
    "[role=toolbar]", "[role=tablist]", "[aria-label=Settings]", "[data-settings-page]",
  ].join(",");
  const settingsDialog = ".settings-modal-container[role=dialog]";
  const protectedContent = [
    "script", "style", "pre", "code", "iframe", "webview", "svg",
    "[contenteditable]:not([contenteditable=false])", "[role=textbox]", "[role=log]",
    "[role=tree]", "[role=treeitem]", "[data-message-id]", "[data-file-path]",
    "[data-project-id]", "[data-workspace-id]", "[data-conversation-id]",
    ".markdown", ".prose", ".monaco-editor", ".xterm",
    "[class*=markdown i]", "[class*=message-content i]", "[class*=chat-message i]",
    "[class*=message-body i]", "[class*=conversation-message i]", "[class*=terminal-panel i]",
    "[class*=project-name i]", "[class*=conversation-title i]", "[class*=workspace-name i]",
    "[class*=file-name i]", "[class*=filename i]", "[class*=folder-name i]",
  ].join(",");
  const attributes = ["aria-label", "title", "placeholder"];
  const changedText = new Map();
  const changedAttributes = new Map();
  const pending = new Set();
  let timer;
  let language;
  let preference;
  let pluginRoot;

  function translateSettings(text) {
    const exact = labels.get(`settings:${text}`);
    if (exact) return exact;

    const shortcut = /^(Shortcut|Remove shortcut) (.+?) for (.+)$/.exec(text);
    if (shortcut) {
      const [, action, keys, label] = shortcut;
      const name = labels.get(`settings:${label}`) ?? labels.get(label) ?? label;
      return `${action === "Shortcut" ? "快捷键" : "移除快捷键"} ${keys}：${name}`;
    }
    const addShortcut = /^Add shortcut for (.+)$/.exec(text);
    if (addShortcut) {
      const [, label] = addShortcut;
      return `添加快捷键：${labels.get(`settings:${label}`) ?? labels.get(label) ?? label}`;
    }
    const plan = /^Your plan:\s*(.+)$/i.exec(text);
    if (plan) return `你的套餐：${labels.get(`settings:${plan[1]}`) ?? labels.get(plan[1]) ?? plan[1]}`;
    const weeklyLimit = /^You have used some of your weekly limit, it will fully refresh in (.+)\.$/.exec(text);
    if (weeklyLimit) {
      const duration = weeklyLimit[1]
        .replace(/(\d+) days?, (\d+) hours?/, "$1 天 $2 小时")
        .replace(/(\d+) hours?, (\d+) minutes?/, "$1 小时 $2 分钟")
        .replace(/(\d+) days?/, "$1 天")
        .replace(/(\d+) hours?/, "$1 小时")
        .replace(/(\d+) minutes?/, "$1 分钟");
      return `您已消耗了部分每周额度，将在 ${duration} 后完全重置刷新。`;
    }
  }

  function inSettings(element) {
    if (element?.closest(settingsDialog)) return true;
    const popup = element?.closest("[role=listbox]");
    return Boolean(popup?.id && document.querySelector(
      `${settingsDialog} [aria-controls="${CSS.escape(popup.id)}"]`,
    ));
  }

  function scopeOf(element) {
    if (!element) return null;
    if (inSettings(element)) return "settings";
    if (element.closest('[data-testid="model-selector-panel"],[data-testid="model-selector-trigger"],[data-testid^="model-usage"]')) return "model";
    if (element.closest('[data-testid="sidecars-view"]')) return "automation";
    if (pluginRoot?.contains(element)) return "plugins";
    if (element.closest(".agy-home")) return "home";
    if (element.closest('.surface-composer-card,[data-testid="pane-titlebar-toolbar"],[role="tablist"],[data-testid^="conversation-"]')) return "conversation";
    return null;
  }

  function translateSurface(text, scope) {
    if (scope === "settings") return translateSettings(text);
    const exact = scope && labels.get(`${scope}:${text}`);
    if (exact) return exact;
    if (scope === "model") {
      const model = /^Select model, current: (.+)$/.exec(text);
      if (model) return `选择模型，当前：${model[1].replace(/\b(?:Extra High|High|Medium|Low)$/u, level => labels.get(`model:${level}`) ?? level)}`;
    }
    if (scope === "automation") {
      const effort = /^((?:Gemini|Claude|GPT).+) \((Extra High|High|Medium|Low)\)$/.exec(text);
      if (effort) return `${effort[1]}（${labels.get(`model:${effort[2]}`) ?? effort[2]}）`;
      const time = /^(\d{1,2}:\d{2}) (AM|PM)$/.exec(text);
      if (time) return `${time[2] === "AM" ? "上午" : "下午"} ${time[1]}`;
    }
    if (scope === "home" || scope === "conversation") {
      const preset = /^Agent permissions preset selector, current: (.+)$/.exec(text);
      if (preset) return `智能体权限预设选择器，当前：${labels.get(preset[1]) ?? preset[1]}`;
      const project = /^Select project, current: (.+)$/.exec(text);
      if (project) return project[1] === "No Project"
        ? "选择项目，当前无项目关联"
        : `选择项目，当前：${project[1]}`;
    }
    if (scope === "plugins") {
      const more = /^See (\d+) more$/.exec(text);
      if (more) return `查看其余 ${more[1]} 个`;
      const actions = /^More actions for (.+)$/.exec(text);
      if (actions) return `${labels.get(`plugins:${actions[1]}`) ?? actions[1]} 的更多操作`;
      const action = /^(See more in|Details for|Install|Add) (.+)$/.exec(text);
      if (action) {
        const [, verb, label] = action;
        const name = labels.get(`plugins:${label}`) ?? label;
        if (verb === "See more in") return `查看更多：${name}`;
        if (verb === "Details for") return `查看详情：${name}`;
        return `${verb === "Install" ? "安装" : "添加"} ${name}`;
      }
    }
  }

  function translate(value, allowWelcome, scope) {
    const trimmed = value.trim();
    if (allowWelcome && scope === "home") {
      for (const [pattern, render] of greetings) {
        const match = pattern.exec(trimmed);
        if (match) return value.replace(trimmed, () => render(match[1]));
      }
    }
    const translation = translateSurface(trimmed, scope) ?? labels.get(trimmed);
    if (scope === "settings" && translation?.startsWith("，")) return translation;
    return translation ? value.replace(trimmed, () => translation) : value;
  }

  function update(node, value, changes, setter, permitted, allowWelcome = false, scope = null) {
    const before = changes.get(node);
    const original = before && value === before.translated ? before.original : value;
    const translated = permitted ? translate(original, allowWelcome, scope) : original;
    if (translated !== value) setter(translated);
    if (translated === original) changes.delete(node);
    else changes.set(node, { original, translated });
  }

  function includeText(node, scope) {
    const parent = node.parentElement;
    if (!parent || parent.closest(protectedContent) || parent.closest("input,textarea,select")) return false;
    if (scope && scope !== "conversation") return true;
    if (parent.closest(control) && !parent.closest('a[href^="/c/"]')) return true;
    const heading = parent.closest(headings);
    const previous = changedText.get(node);
    const original = previous?.translated === node.data ? previous.original : node.data;
    if (heading) return Boolean(parent.closest(chrome) || parent.closest("main"));
    return original.trim() === composerHint && parent.matches("p.pointer-events-none") &&
      Boolean(parent.closest(".surface-composer-card"));
  }

  function updateText(node) {
    const scope = scopeOf(node.parentElement);
    update(
      node, node.data, changedText, value => { node.data = value; },
      includeText(node, scope), Boolean(node.parentElement?.closest(headings)), scope,
    );
  }

  function updateAttributes(element) {
    const permitted = !element.closest(protectedContent) && !element.closest('a[href^="/c/"]');
    const changes = changedAttributes.get(element) ?? new Map();
    const scope = scopeOf(element);
    for (const name of attributes) {
      const value = element.getAttribute(name);
      if (value === null) changes.delete(name);
      else update(name, value, changes, result => element.setAttribute(name, result), permitted, false, scope);
    }
    if (changes.size) changedAttributes.set(element, changes);
    else changedAttributes.delete(element);
  }

  function visit(node) {
    if (!node.isConnected) return;
    if (node.nodeType === Node.TEXT_NODE) {
      updateText(node);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.closest(protectedContent)) {
      // A framework can move an existing node from UI chrome into the conversation.
      for (const text of changedText.keys()) if (node.contains(text)) updateText(text);
      for (const element of changedAttributes.keys()) if (node.contains(element)) updateAttributes(element);
      return;
    }
    if (node.matches(control)) updateAttributes(node);
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(child) {
        if (child.nodeType === Node.ELEMENT_NODE && child.matches(protectedContent)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    while (walker.nextNode()) {
      const child = walker.currentNode;
      if (child.nodeType === Node.TEXT_NODE) updateText(child);
      else if (child.matches(control)) updateAttributes(child);
    }
  }

  function flush() {
    timer = undefined;
    observer.disconnect();
    pluginRoot = document.querySelector('[data-testid="plugin-detail"]') ??
      document.querySelector('[data-testid="plugins-tabs"]')?.closest(".overflow-y-auto");
    for (const node of pending) visit(node);
    pending.clear();
    for (const [node, entry] of changedText) {
      if (!node.isConnected) {
        if (node.data === entry.translated) node.data = entry.original;
        changedText.delete(node);
      }
    }
    for (const [element, entries] of changedAttributes) {
      if (!element.isConnected) {
        restoreAttributes(element, entries);
        changedAttributes.delete(element);
      }
    }
    if (language === "zh") {
      observer.observe(document.documentElement, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: [...attributes, "class", "role", "contenteditable"],
      });
    }
  }

  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === "childList") {
        for (const node of record.addedNodes) pending.add(node);
      } else {
        pending.add(record.target);
      }
    }
    if (timer === undefined) timer = setTimeout(flush, 90);
  });

  function restoreAttributes(element, entries) {
    for (const [name, entry] of entries) {
      if (element.getAttribute(name) === entry.translated) element.setAttribute(name, entry.original);
    }
  }

  function clearTranslations() {
    clearTimeout(timer);
    timer = undefined;
    observer.disconnect();
    pending.clear();
    for (const [node, entry] of changedText) {
      if (node.data === entry.translated) node.data = entry.original;
    }
    for (const [element, entries] of changedAttributes) restoreAttributes(element, entries);
    changedText.clear();
    changedAttributes.clear();
  }

  const switcher = document.createElement("div");
  switcher.id = "local-antigravity-language-switch";
  const shadow = switcher.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = `
    :host {
      position: fixed;
      top: 7px;
      right: 48px;
      z-index: 2147483647;
      -webkit-app-region: no-drag;
      color-scheme: light dark;
      user-select: none;
    }
    .switch {
      display: flex;
      gap: 2px;
      padding: 2px;
      border: 1px solid light-dark(#c9c9d1, #46464f);
      border-radius: 7px;
      background: light-dark(#fafafe, #19191e);
      font: 600 11px/1.2 system-ui, sans-serif;
    }
    button {
      -webkit-app-region: no-drag;
      min-width: 27px;
      min-height: 22px;
      border: 0;
      border-radius: 4px;
      padding: 1px 4px;
      color: light-dark(#444450, #c4c4cd);
      background: transparent;
      font: inherit;
      cursor: pointer;
    }
    button[aria-pressed="true"] {
      color: light-dark(#252633, #f4f4ff);
      background: light-dark(#e2e4f2, #3d4055);
    }
    button:focus-visible { outline: 2px solid #838ef0; outline-offset: 1px; }
  `;
  const buttons = document.createElement("div");
  buttons.className = "switch";
  buttons.setAttribute("role", "group");
  buttons.setAttribute("aria-label", "界面语言 / Interface language");
  const choices = new Map();
  for (const [code, text, label] of [["zh", "中", "简体中文"], ["en", "EN", "English"]]) {
    const button = document.createElement("button");
    button.type = "button";
    button.lang = code === "zh" ? "zh-CN" : "en";
    button.textContent = text;
    button.title = label;
    button.setAttribute("aria-label", label);
    button.addEventListener("click", () => {
      if (code === language) return;
      preference = { language: code, time: Date.now() };
      setLanguage(code);
    });
    choices.set(code, button);
    buttons.append(button);
  }
  shadow.append(style, buttons);
  document.body.append(switcher);

  function setLanguage(next) {
    if (language === next) return;
    language = next;
    for (const [code, button] of choices) button.setAttribute("aria-pressed", String(code === language));
    if (language === "zh") {
      pending.add(document.documentElement);
      flush();
    } else {
      clearTranslations();
    }
  }

  globalThis[key] = {
    restore() {
      clearTranslations();
      switcher.remove();
      delete globalThis[key];
    },
    setLanguage,
    takePreference() {
      const change = preference;
      preference = undefined;
      return change;
    },
  };
  setLanguage(initialLanguage);
  return true;
}
