'use strict';
/*! Generated from web/. Includes markdown-it (MIT), see web/vendor/markdown-it.LICENSE. */
(() => {
function createPrompts({ node, button, send }, root = document) {
    const panel = root.getElementById('questions');
    const cards = new Map();
    let currentId;
    function questionField(q, index, nonce) {
        const field = node('fieldset', 'answer-field');
        field.append(node('legend', '', q.header), node('p', 'question-text', q.question));
        if (q.multiSelect)
            field.append(node('div', 'meta', 'Select all that apply'));
        const other = node('textarea', 'answer-text');
        other.placeholder = 'Or type your answer';
        other.maxLength = 8000;
        other.rows = 2;
        other.setAttribute('aria-label', `Custom answer: ${q.header}`);
        const inputs = q.options.map(opt => {
            const row = node('label', 'answer-option');
            const control = node('input');
            control.type = q.multiSelect ? 'checkbox' : 'radio';
            control.name = `${nonce}-${index}`;
            control.onchange = () => { if (!q.multiSelect)
                other.value = ''; };
            const body = node('span');
            body.append(node('strong', '', opt.label), node('span', 'meta', opt.description));
            if (opt.hasPreview)
                body.append(node('span', 'meta', 'Preview available in terminal'));
            row.append(control, body);
            field.append(row);
            return control;
        });
        other.oninput = () => {
            if (!q.multiSelect && other.value.trim())
                for (const control of inputs)
                    control.checked = false;
        };
        field.append(other);
        return { field, read() {
                const optionIndexes = inputs.flatMap((control, i) => control.checked ? [i] : []);
                const text = other.value.trim();
                if (!optionIndexes.length && !text)
                    return;
                return { questionIndex: index, optionIndexes, ...(text ? { text } : {}) };
            } };
    }
    function expandable(session, nonce, title, kind) {
        const card = node('details', kind === 'question' ? 'question-card' : 'question-card permission-request');
        card.open = true;
        const origin = node('div', 'question-origin', `${session.bridge ? 'Terminal Pi' : 'Pi'} / ${session.title}`);
        const content = node('div', 'answer-content');
        const dialog = node('dialog', 'answer-dialog');
        const heading = node('div', 'answer-heading');
        dialog.setAttribute('aria-label', title);
        const collapse = () => {
            if (dialog.open)
                dialog.close();
            if (content.parentElement === dialog)
                card.append(content);
            dialog.remove();
        };
        const close = button('Back', 'Return to the inline card', collapse, 'secondary');
        heading.append(node('strong', '', title), close);
        dialog.append(heading);
        dialog.oncancel = event => { event.preventDefault(); collapse(); };
        const expand = button('Expand', 'Show full request', () => {
            if (dialog.open || currentId !== session.id || !cards.has(nonce))
                return;
            panel.append(dialog);
            dialog.append(content);
            dialog.showModal();
            dialog.scrollTop = 0;
        }, `secondary expand-${kind}`);
        origin.append(expand);
        card.append(node('summary', '', title), origin, content);
        return { card, content, collapse };
    }
    function build(session, item) {
        const title = `Needs your answer · ${item.questions[0].header}`;
        const { card, content, collapse } = expandable(session, item.nonce, title, 'question');
        const fields = item.questions.map((q, i) => questionField(q, i, item.nonce));
        for (const { field } of fields)
            content.append(field);
        const feedback = node('span', 'meta');
        feedback.setAttribute('role', 'status');
        const submit = button('Send answers', 'Send answers to Pi', () => {
            if (submit.disabled || currentId !== session.id || !cards.has(item.nonce))
                return;
            const answers = fields.map(f => f.read());
            const missing = answers.findIndex(a => !a);
            if (missing !== -1) {
                feedback.textContent = 'Answer every question first.';
                fields[missing].field.querySelector('input')?.focus();
                return;
            }
            submit.disabled = true;
            for (const { field } of fields)
                field.disabled = true;
            feedback.textContent = 'Sending…';
            send('answer', { id: session.id, toolCallId: item.toolCallId, nonce: item.nonce, answers: answers.filter(a => a !== undefined) });
        }, 'send-answer');
        const bar = node('div', 'answer-bar');
        bar.append(feedback, submit);
        content.append(bar);
        return { card, collapse, finish(error) {
                feedback.textContent = error || 'Answered';
                if (error) {
                    submit.disabled = false;
                    for (const { field } of fields)
                        field.disabled = false;
                }
            } };
    }
    function reviewTitle(item) {
        const surface = item.surface && item.surface !== item.tool ? ` · ${item.surface}` : '';
        return `Permission · ${item.agent} / ${item.tool}${surface}`;
    }
    function decision(session, item) {
        const { card, content, collapse } = expandable(session, item.nonce, reviewTitle(item), 'permission');
        if (item.ruleFloor === 'fail-closed') {
            content.append(node('strong', 'review-warning', 'Pi could not validate the permission policy. Review this request manually.'));
        }
        content.append(node('pre', 'tool-output review-body', item.body));
        const feedback = node('span', 'meta', 'No permanent rule will be saved.');
        const bar = node('div', 'answer-bar');
        const actions = [];
        for (const [label, verdict] of [['In terminal', 'defer'], ['Deny', 'deny'], ['Allow once', 'allow']]) {
            if (verdict === 'defer' && !session.bridge)
                continue;
            const control = button(label, label, () => {
                if (control.disabled || session.id !== currentId || !cards.has(item.nonce))
                    return;
                for (const action of actions)
                    action.disabled = true;
                feedback.textContent = 'Sending decision…';
                send('reviewDecision', { id: session.id, requestId: item.requestId, nonce: item.nonce, verdict });
            }, `review-${verdict}`);
            actions.push(control);
            bar.append(control);
        }
        content.append(bar, feedback);
        return { card, collapse, finish(error) {
                feedback.textContent = error || 'Decision submitted';
                if (error)
                    for (const action of actions)
                        action.disabled = false;
            } };
    }
    function update(session, items, permission) {
        if (currentId !== session?.id) {
            for (const entry of cards.values())
                entry.collapse?.();
            cards.clear();
            currentId = session?.id;
            panel.replaceChildren();
        }
        const active = [];
        if (session?.managed) {
            if (permission)
                active.push(permission);
            active.push(...items);
        }
        for (const [nonce, entry] of cards) {
            if (!active.some(item => item.nonce === nonce)) {
                entry.collapse?.();
                entry.card.remove();
                cards.delete(nonce);
            }
        }
        if (session)
            for (const item of active) {
                if (cards.has(item.nonce))
                    continue;
                const isReview = 'requestId' in item;
                const entry = isReview ? decision(session, item) : build(session, item);
                cards.set(item.nonce, entry);
                if (isReview) {
                    for (const other of cards.values())
                        other.collapse?.();
                    panel.prepend(entry.card);
                    panel.scrollTop = 0;
                }
                else
                    panel.append(entry.card);
            }
        if (permission) {
            const summary = cards.get(permission.nonce)?.card.querySelector('summary');
            if (summary) {
                const queued = permission.waiting ? ` · +${permission.waiting} queued` : '';
                summary.textContent = reviewTitle(permission) + queued;
            }
        }
        panel.hidden = !cards.size;
    }
    function result(data) {
        if (data.id === currentId)
            cards.get(data.nonce)?.finish(data.error);
    }
    return { update, result };
}
Object.assign(window, { piQuestions: createPrompts });

function createPending(root = document, signal) {
    const queue = root.getElementById('message-queue');
    let stamp = '', receipt = '', check;
    document.addEventListener('visibilitychange', () => check?.(), { signal });
    function update(id, data, review, acknowledge) {
        const next = JSON.stringify([id, data]);
        if (stamp !== next) {
            stamp = next;
            queue.replaceChildren();
            const rows = data?.rows || [];
            queue.hidden = !rows.length && !data?.pending;
            if (!queue.hidden && data) {
                const heading = document.createElement('strong');
                heading.textContent = rows.length ? `Queued · ${data.count}` : 'Queued · text unavailable from Pi';
                queue.append(heading);
                for (const row of rows) {
                    const item = document.createElement('div');
                    const label = document.createElement('small');
                    label.textContent = row.kind === 'followUp' ? 'Follow-up' : 'Steer';
                    const body = document.createElement('span');
                    body.textContent = row.text + (row.clipped ? '…' : '');
                    item.append(label, body);
                    queue.append(item);
                }
                if (data.count > rows.length)
                    queue.append(`+ ${data.count - rows.length} more`);
            }
        }
        if (!review) {
            check = undefined;
            receipt = '';
            return;
        }
        check = () => {
            const card = root.querySelector('#questions .permission-request');
            if (receipt === review.nonce || document.hidden || !card?.getClientRects?.().length)
                return;
            receipt = review.nonce;
            const { nonce, requestId } = review;
            Promise.resolve(acknowledge({ nonce, requestId })).catch(() => { if (receipt === nonce)
                receipt = ''; });
        };
        check();
    }
    return update;
}
Object.assign(window, { piPending: createPending });

function createSessionForm({ node, send }) {
    const get = (id) => document.getElementById(id);
    const dialog = get('new-session');
    const name = get('new-name');
    const folder = get('new-folder');
    const start = get('new-start');
    const browse = get('new-browse');
    const cancel = get('new-cancel');
    const error = get('new-error');
    let chosen = '', pending = false;
    function select(cwd) {
        chosen = cwd || '';
        get('new-path').textContent = chosen || 'No local folder selected.';
        start.disabled = pending || !chosen;
    }
    function options(folders, selected) {
        const path = selected || folders[0]?.cwd;
        folder.replaceChildren();
        for (const item of folders) {
            const leaf = item.cwd.split('/').pop() || item.cwd;
            const option = node('option', '', `${item.source} · ${leaf}`);
            option.value = item.cwd;
            option.title = item.cwd;
            option.selected = item.cwd === path;
            folder.append(option);
        }
        folder.hidden = !folders.length;
        select(path);
    }
    function loading(active) {
        pending = active;
        start.textContent = active ? 'Starting…' : 'Start chat';
        start.disabled = active || !chosen;
        name.disabled = folder.disabled = browse.disabled = cancel.disabled = active;
        dialog.setAttribute('aria-busy', String(active));
    }
    function close() {
        if (dialog.close)
            dialog.close();
        else
            dialog.removeAttribute('open');
    }
    function dismiss() {
        if (pending)
            return;
        send('newSession', { action: 'cancel' });
        close();
        get('new').focus();
    }
    folder.onchange = () => { error.textContent = ''; select(folder.value); };
    browse.onclick = () => send('newSession', { action: 'browse', folder: chosen });
    cancel.onclick = dismiss;
    dialog.oncancel = e => { e.preventDefault(); dismiss(); };
    start.onclick = () => {
        if (pending || !chosen)
            return;
        error.textContent = '';
        loading(true);
        send('newSession', { action: 'start', folder: chosen, name: name.value.trim() });
    };
    name.onkeydown = e => {
        if (e.key === 'Enter' && !e.isComposing) {
            e.preventDefault();
            start.click();
        }
    };
    function receive(data) {
        switch (data.newSession) {
            case 'open':
                loading(false);
                name.value = '';
                error.textContent = '';
                options(data.folders);
                if (!dialog.hasAttribute('open')) {
                    if (dialog.showModal)
                        dialog.showModal();
                    else
                        dialog.setAttribute('open', '');
                }
                if (chosen)
                    name.focus();
                else
                    browse.focus();
                break;
            case 'folders':
                error.textContent = '';
                options(data.folders, data.folder);
                break;
            case 'created':
                close();
                break;
            case 'idle':
                loading(false);
                break;
            case 'error':
                loading(false);
                error.textContent = data.message;
                break;
        }
    }
    return { receive };
}
Object.assign(window, { piNewSession: createSessionForm });

(function(e,t){typeof exports==`object`&&typeof module<`u`?module.exports=t():typeof define==`function`&&define.amd?define([],t):(e=typeof globalThis<`u`?globalThis:e||self,e.markdownit=t())})(this,function(){var e=Object.defineProperty,t=(t,n)=>{let r={};for(var i in t)e(r,i,{get:t[i],enumerable:!0});return n||e(r,Symbol.toStringTag,{value:`Module`}),r},n={};function r(e){let t=n[e];if(t)return t;t=n[e]=[];for(let e=0;e<128;e++){let n=String.fromCharCode(e);t.push(n)}for(let n=0;n<e.length;n++){let r=e.charCodeAt(n);t[r]=`%`+(`0`+r.toString(16).toUpperCase()).slice(-2)}return t}function i(e,t){typeof t!=`string`&&(t=i.defaultChars);let n=r(t);return e.replace(/(%[a-f0-9]{2})+/gi,function(e){let t=``;for(let r=0,i=e.length;r<i;r+=3){let a=parseInt(e.slice(r+1,r+3),16);if(a<128)t+=n[a];else{if((a&224)==192&&r+3<i){let n=parseInt(e.slice(r+4,r+6),16);if((n&192)==128){let e=a<<6&1984|n&63;t+=e<128?`��`:String.fromCharCode(e),r+=3;continue}}if((a&240)==224&&r+6<i){let n=parseInt(e.slice(r+4,r+6),16),i=parseInt(e.slice(r+7,r+9),16);if((n&192)==128&&(i&192)==128){let e=a<<12&61440|n<<6&4032|i&63;t+=e<2048||e>=55296&&e<=57343?`���`:String.fromCharCode(e),r+=6;continue}}if((a&248)==240&&r+9<i){let n=parseInt(e.slice(r+4,r+6),16),i=parseInt(e.slice(r+7,r+9),16),o=parseInt(e.slice(r+10,r+12),16);if((n&192)==128&&(i&192)==128&&(o&192)==128){let e=a<<18&1835008|n<<12&258048|i<<6&4032|o&63;e<65536||e>1114111?t+=`����`:(e-=65536,t+=String.fromCharCode(55296+(e>>10),56320+(e&1023))),r+=9;continue}}t+=`�`}}return t})}i.defaultChars=`;/?:@&=+$,#`,i.componentChars=``;var a={};function o(e){let t=a[e];if(t)return t;t=a[e]=[];for(let e=0;e<128;e++){let n=String.fromCharCode(e);/^[0-9a-z]$/i.test(n)?t.push(n):t.push(`%`+(`0`+e.toString(16).toUpperCase()).slice(-2))}for(let n=0;n<e.length;n++)t[e.charCodeAt(n)]=e[n];return t}function s(e,t,n){typeof t!=`string`&&(n=t,t=s.defaultChars),n===void 0&&(n=!0);let r=o(t),i=``;for(let t=0,a=e.length;t<a;t++){let o=e.charCodeAt(t);if(n&&o===37&&t+2<a&&/^[0-9a-f]{2}$/i.test(e.slice(t+1,t+3)))i+=e.slice(t,t+3),t+=2;else if(o<128)i+=r[o];else if(o>=55296&&o<=57343){if(o>=55296&&o<=56319&&t+1<a){let n=e.charCodeAt(t+1);if(n>=56320&&n<=57343){i+=encodeURIComponent(e[t]+e[t+1]),t++;continue}}i+=`%EF%BF%BD`}else i+=encodeURIComponent(e[t])}return i}s.defaultChars=`;/?:@&=+$,-_.!~*'()#`,s.componentChars=`-_.!~*'()`;function c(e){let t=``;return t+=e.protocol||``,t+=e.slashes?`//`:``,t+=e.auth?e.auth+`@`:``,e.hostname&&e.hostname.indexOf(`:`)!==-1?t+=`[`+e.hostname+`]`:t+=e.hostname||``,t+=e.port?`:`+e.port:``,t+=e.pathname||``,t+=e.search||``,t+=e.hash||``,t}function l(){this.protocol=null,this.slashes=null,this.auth=null,this.port=null,this.hostname=null,this.hash=null,this.search=null,this.pathname=null}var u=/^([a-z0-9.+-]+:)/i,d=/:[0-9]*$/,f=/^(\/\/?(?!\/)[^\?\s]*)(\?[^\s]*)?$/,p=[`%`,`/`,`?`,`;`,`#`,`'`,`{`,`}`,`|`,`\\`,`^`,"`",`<`,`>`,`"`,"`",` `,`\r`,`
`,`	`],m=[`/`,`?`,`#`],h=255,g=/^[+a-z0-9A-Z_-]{0,63}$/,_=/^([+a-z0-9A-Z_-]{0,63})(.*)$/,v={javascript:!0,"javascript:":!0},y={http:!0,https:!0,ftp:!0,gopher:!0,file:!0,"http:":!0,"https:":!0,"ftp:":!0,"gopher:":!0,"file:":!0};function b(e,t){if(e&&e instanceof l)return e;let n=new l;return n.parse(e,t),n}l.prototype.parse=function(e,t){let n,r,i,a=e;if(a=a.trim(),!t&&e.split(`#`).length===1){let e=f.exec(a);if(e)return this.pathname=e[1],e[2]&&(this.search=e[2]),this}let o=u.exec(a);if(o&&(o=o[0],n=o.toLowerCase(),this.protocol=o,a=a.substr(o.length)),(t||o||a.match(/^\/\/[^@\/]+@[^@\/]+/))&&(i=a.substr(0,2)===`//`,i&&!(o&&v[o])&&(a=a.substr(2),this.slashes=!0)),!v[o]&&(i||o&&!y[o])){let e=-1;for(let t=0;t<m.length;t++)r=a.indexOf(m[t]),r!==-1&&(e===-1||r<e)&&(e=r);let t,n;n=e===-1?a.lastIndexOf(`@`):a.lastIndexOf(`@`,e),n!==-1&&(t=a.slice(0,n),a=a.slice(n+1),this.auth=t),e=-1;for(let t=0;t<p.length;t++)r=a.indexOf(p[t]),r!==-1&&(e===-1||r<e)&&(e=r);e===-1&&(e=a.length),a[e-1]===`:`&&e--;let i=a.slice(0,e);a=a.slice(e),this.parseHost(i),this.hostname=this.hostname||``;let o=this.hostname[0]===`[`&&this.hostname[this.hostname.length-1]===`]`;if(!o){let e=this.hostname.split(/\./);for(let t=0,n=e.length;t<n;t++){let n=e[t];if(n&&!n.match(g)){let r=``;for(let e=0,t=n.length;e<t;e++)n.charCodeAt(e)>127?r+=`x`:r+=n[e];if(!r.match(g)){let r=e.slice(0,t),i=e.slice(t+1),o=n.match(_);o&&(r.push(o[1]),i.unshift(o[2])),i.length&&(a=i.join(`.`)+a),this.hostname=r.join(`.`);break}}}}this.hostname.length>h&&(this.hostname=``),o&&(this.hostname=this.hostname.substr(1,this.hostname.length-2))}let s=a.indexOf(`#`);s!==-1&&(this.hash=a.substr(s),a=a.slice(0,s));let c=a.indexOf(`?`);return c!==-1&&(this.search=a.substr(c),a=a.slice(0,c)),a&&(this.pathname=a),y[n]&&this.hostname&&!this.pathname&&(this.pathname=``),this},l.prototype.parseHost=function(e){let t=d.exec(e);t&&(t=t[0],t!==`:`&&(this.port=t.substr(1)),e=e.substr(0,e.length-t.length)),e&&(this.hostname=e)};var x=t({decode:()=>i,encode:()=>s,format:()=>c,parse:()=>b}),S=t({Any:()=>C,Cc:()=>ee,Cf:()=>te,P:()=>ne,S:()=>re,Z:()=>ie}),C=/[\0-\uD7FF\uE000-\uFFFF]|[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/,ee=/[\0-\x1F\x7F-\x9F]/,te=/[\xAD\u0600-\u0605\u061C\u06DD\u070F\u0890\u0891\u08E2\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF\uFFF9-\uFFFB]|\uD804[\uDCBD\uDCCD]|\uD80D[\uDC30-\uDC3F]|\uD82F[\uDCA0-\uDCA3]|\uD834[\uDD73-\uDD7A]|\uDB40[\uDC01\uDC20-\uDC7F]/,ne=/[!-#%-\*,-\/:;\?@\[-\]_\{\}\xA1\xA7\xAB\xB6\xB7\xBB\xBF\u037E\u0387\u055A-\u055F\u0589\u058A\u05BE\u05C0\u05C3\u05C6\u05F3\u05F4\u0609\u060A\u060C\u060D\u061B\u061D-\u061F\u066A-\u066D\u06D4\u0700-\u070D\u07F7-\u07F9\u0830-\u083E\u085E\u0964\u0965\u0970\u09FD\u0A76\u0AF0\u0C77\u0C84\u0DF4\u0E4F\u0E5A\u0E5B\u0F04-\u0F12\u0F14\u0F3A-\u0F3D\u0F85\u0FD0-\u0FD4\u0FD9\u0FDA\u104A-\u104F\u10FB\u1360-\u1368\u1400\u166E\u169B\u169C\u16EB-\u16ED\u1735\u1736\u17D4-\u17D6\u17D8-\u17DA\u1800-\u180A\u1944\u1945\u1A1E\u1A1F\u1AA0-\u1AA6\u1AA8-\u1AAD\u1B4E\u1B4F\u1B5A-\u1B60\u1B7D-\u1B7F\u1BFC-\u1BFF\u1C3B-\u1C3F\u1C7E\u1C7F\u1CC0-\u1CC7\u1CD3\u2010-\u2027\u2030-\u2043\u2045-\u2051\u2053-\u205E\u207D\u207E\u208D\u208E\u2308-\u230B\u2329\u232A\u2768-\u2775\u27C5\u27C6\u27E6-\u27EF\u2983-\u2998\u29D8-\u29DB\u29FC\u29FD\u2CF9-\u2CFC\u2CFE\u2CFF\u2D70\u2E00-\u2E2E\u2E30-\u2E4F\u2E52-\u2E5D\u3001-\u3003\u3008-\u3011\u3014-\u301F\u3030\u303D\u30A0\u30FB\uA4FE\uA4FF\uA60D-\uA60F\uA673\uA67E\uA6F2-\uA6F7\uA874-\uA877\uA8CE\uA8CF\uA8F8-\uA8FA\uA8FC\uA92E\uA92F\uA95F\uA9C1-\uA9CD\uA9DE\uA9DF\uAA5C-\uAA5F\uAADE\uAADF\uAAF0\uAAF1\uABEB\uFD3E\uFD3F\uFE10-\uFE19\uFE30-\uFE52\uFE54-\uFE61\uFE63\uFE68\uFE6A\uFE6B\uFF01-\uFF03\uFF05-\uFF0A\uFF0C-\uFF0F\uFF1A\uFF1B\uFF1F\uFF20\uFF3B-\uFF3D\uFF3F\uFF5B\uFF5D\uFF5F-\uFF65]|\uD800[\uDD00-\uDD02\uDF9F\uDFD0]|\uD801\uDD6F|\uD802[\uDC57\uDD1F\uDD3F\uDE50-\uDE58\uDE7F\uDEF0-\uDEF6\uDF39-\uDF3F\uDF99-\uDF9C]|\uD803[\uDD6E\uDEAD\uDED0\uDF55-\uDF59\uDF86-\uDF89]|\uD804[\uDC47-\uDC4D\uDCBB\uDCBC\uDCBE-\uDCC1\uDD40-\uDD43\uDD74\uDD75\uDDC5-\uDDC8\uDDCD\uDDDB\uDDDD-\uDDDF\uDE38-\uDE3D\uDEA9\uDFD4\uDFD5\uDFD7\uDFD8]|\uD805[\uDC4B-\uDC4F\uDC5A\uDC5B\uDC5D\uDCC6\uDDC1-\uDDD7\uDE41-\uDE43\uDE60-\uDE6C\uDEB9\uDF3C-\uDF3E]|\uD806[\uDC3B\uDD44-\uDD46\uDDE2\uDE3F-\uDE46\uDE9A-\uDE9C\uDE9E-\uDEA2\uDF00-\uDF09\uDFE1]|\uD807[\uDC41-\uDC45\uDC70\uDC71\uDEF7\uDEF8\uDF43-\uDF4F\uDFFF]|\uD809[\uDC70-\uDC74]|\uD80B[\uDFF1\uDFF2]|\uD81A[\uDE6E\uDE6F\uDEF5\uDF37-\uDF3B\uDF44]|\uD81B[\uDD6D-\uDD6F\uDE97-\uDE9A\uDFE2]|\uD82F\uDC9F|\uD836[\uDE87-\uDE8B]|\uD839\uDDFF|\uD83A[\uDD5E\uDD5F]/,re=/[\$\+<->\^`\|~\xA2-\xA6\xA8\xA9\xAC\xAE-\xB1\xB4\xB8\xD7\xF7\u02C2-\u02C5\u02D2-\u02DF\u02E5-\u02EB\u02ED\u02EF-\u02FF\u0375\u0384\u0385\u03F6\u0482\u058D-\u058F\u0606-\u0608\u060B\u060E\u060F\u06DE\u06E9\u06FD\u06FE\u07F6\u07FE\u07FF\u0888\u09F2\u09F3\u09FA\u09FB\u0AF1\u0B70\u0BF3-\u0BFA\u0C7F\u0D4F\u0D79\u0E3F\u0F01-\u0F03\u0F13\u0F15-\u0F17\u0F1A-\u0F1F\u0F34\u0F36\u0F38\u0FBE-\u0FC5\u0FC7-\u0FCC\u0FCE\u0FCF\u0FD5-\u0FD8\u109E\u109F\u1390-\u1399\u166D\u17DB\u1940\u19DE-\u19FF\u1B61-\u1B6A\u1B74-\u1B7C\u1FBD\u1FBF-\u1FC1\u1FCD-\u1FCF\u1FDD-\u1FDF\u1FED-\u1FEF\u1FFD\u1FFE\u2044\u2052\u207A-\u207C\u208A-\u208C\u20A0-\u20C1\u2100\u2101\u2103-\u2106\u2108\u2109\u2114\u2116-\u2118\u211E-\u2123\u2125\u2127\u2129\u212E\u213A\u213B\u2140-\u2144\u214A-\u214D\u214F\u218A\u218B\u2190-\u2307\u230C-\u2328\u232B-\u2429\u2440-\u244A\u249C-\u24E9\u2500-\u2767\u2794-\u27C4\u27C7-\u27E5\u27F0-\u2982\u2999-\u29D7\u29DC-\u29FB\u29FE-\u2B73\u2B76-\u2BFF\u2CE5-\u2CEA\u2E50\u2E51\u2E80-\u2E99\u2E9B-\u2EF3\u2F00-\u2FD5\u2FF0-\u2FFF\u3004\u3012\u3013\u3020\u3036\u3037\u303E\u303F\u309B\u309C\u3190\u3191\u3196-\u319F\u31C0-\u31E5\u31EF\u3200-\u321E\u322A-\u3247\u3250\u3260-\u327F\u328A-\u32B0\u32C0-\u33FF\u4DC0-\u4DFF\uA490-\uA4C6\uA700-\uA716\uA720\uA721\uA789\uA78A\uA828-\uA82B\uA836-\uA839\uAA77-\uAA79\uAB5B\uAB6A\uAB6B\uFB29\uFBB2-\uFBD2\uFD40-\uFD4F\uFD90\uFD91\uFDC8-\uFDCF\uFDFC-\uFDFF\uFE62\uFE64-\uFE66\uFE69\uFF04\uFF0B\uFF1C-\uFF1E\uFF3E\uFF40\uFF5C\uFF5E\uFFE0-\uFFE6\uFFE8-\uFFEE\uFFFC\uFFFD]|\uD800[\uDD37-\uDD3F\uDD79-\uDD89\uDD8C-\uDD8E\uDD90-\uDD9C\uDDA0\uDDD0-\uDDFC]|\uD802[\uDC77\uDC78\uDEC8]|\uD803[\uDD8E\uDD8F\uDED1-\uDED8]|\uD805\uDF3F|\uD807[\uDFD5-\uDFF1]|\uD81A[\uDF3C-\uDF3F\uDF45]|\uD82F\uDC9C|\uD833[\uDC00-\uDCEF\uDCFA-\uDCFC\uDD00-\uDEB3\uDEBA-\uDED0\uDEE0-\uDEF0\uDF50-\uDFC3]|\uD834[\uDC00-\uDCF5\uDD00-\uDD26\uDD29-\uDD64\uDD6A-\uDD6C\uDD83\uDD84\uDD8C-\uDDA9\uDDAE-\uDDEA\uDE00-\uDE41\uDE45\uDF00-\uDF56]|\uD835[\uDEC1\uDEDB\uDEFB\uDF15\uDF35\uDF4F\uDF6F\uDF89\uDFA9\uDFC3]|\uD836[\uDC00-\uDDFF\uDE37-\uDE3A\uDE6D-\uDE74\uDE76-\uDE83\uDE85\uDE86]|\uD838[\uDD4F\uDEFF]|\uD83B[\uDCAC\uDCB0\uDD2E\uDEF0\uDEF1]|\uD83C[\uDC00-\uDC2B\uDC30-\uDC93\uDCA0-\uDCAE\uDCB1-\uDCBF\uDCC1-\uDCCF\uDCD1-\uDCF5\uDD0D-\uDDAD\uDDE6-\uDE02\uDE10-\uDE3B\uDE40-\uDE48\uDE50\uDE51\uDE60-\uDE65\uDF00-\uDFFF]|\uD83D[\uDC00-\uDED8\uDEDC-\uDEEC\uDEF0-\uDEFC\uDF00-\uDFD9\uDFE0-\uDFEB\uDFF0]|\uD83E[\uDC00-\uDC0B\uDC10-\uDC47\uDC50-\uDC59\uDC60-\uDC87\uDC90-\uDCAD\uDCB0-\uDCBB\uDCC0\uDCC1\uDCD0-\uDCD8\uDD00-\uDE57\uDE60-\uDE6D\uDE70-\uDE7C\uDE80-\uDE8A\uDE8E-\uDEC6\uDEC8\uDECD-\uDEDC\uDEDF-\uDEEA\uDEEF-\uDEF8\uDF00-\uDF92\uDF94-\uDFEF\uDFFA]/,ie=/[ \xA0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]/,ae=[8364,0,8218,402,8222,8230,8224,8225,710,8240,352,8249,338,0,381,0,0,8216,8217,8220,8221,8226,8211,8212,732,8482,353,8250,339,0,382,376];function oe(e){return e===0||e>=55296&&e<=57343||e>1114111}function se(e){return oe(e)?65533:e>=128&&e<=159&&ae[e-128]||e}function ce(e){return e-1>>>0<127||e-160>>>0<55136?String.fromCharCode(e):String.fromCodePoint(se(e))}var w=(()=>{let e=new Uint8Array(127),t=0;for(let n=33;n<=126;n++)n!==34&&n!==36&&n!==92&&(e[n]=t++);return e})();function le(e,t,n,r,i,a){let o=e.length,s=a*90,c=0,l=()=>{let t=w[e.charCodeAt(c++)];return t<a?t:t*91-s+w[e.charCodeAt(c++)]},u=n-r,d=n+i,f=new Int32Array(d);f.fill(-1,r,a),f.fill(-1,a+u,d);let p=new Int32Array(d),m=new Int32Array(d);function h(t,n){let r=0,i=n,a=n+t;for(;i<a;){let t=w[e.charCodeAt(c++)];if(t<89)r+=t,f[i++]=r;else if(t===89){let t=w[e.charCodeAt(c++)]+2;for(;t--;)f[i++]=++r}else{let t=w[e.charCodeAt(c++)];r+=89+(t<90?t*91+w[e.charCodeAt(c++)]:w[e.charCodeAt(c++)]*8281+w[e.charCodeAt(c++)]*91+w[e.charCodeAt(c++)]),f[i++]=r}}}h(r,0),h(u,a);let g=new Int32Array(i*2),_=0,v=0;function y(e,t){for(let n=0;n<e;n++){let e=t+n,r=l(),i=l();g[v*2]=r,g[v*2+1]=i,v+=1,p[e]=_;let a=(f[r]<0?m[r]:1)+(f[i]<0?m[i]:1);m[e]=a,_+=a}}y(i-a+r,a+u),y(a-r,r);let b=new Uint16Array(_),x=0;for(let e=0;e<v;e++)for(let t=0;t<2;t++){let n=g[e*2+t],r=f[n];if(r<0){let e=p[n],t=e+m[n];for(;e<t;)b[x++]=b[e++]}else b[x++]=r}let S=new Uint16Array(t),C=0;for(;c<o;){let t=w[e.charCodeAt(c++)];t>=a&&(t=t*91-s+w[e.charCodeAt(c++)]);let n=f[t];if(n<0){let e=p[t],n=e+m[t];for(;e<n;)S[C++]=b[e++]}else S[C++]=n}return S}var ue=le("!}.&u%}'&}*'~!6*)%&,~!J~!J~%L~y<~!R,~~%Lu~~#GD~~#|)1#%}^%}2%+#.##%##%}&%##%'#%##&%#%#'%#&#%#&#'#%%#&#%##%#)%''%&%#%#'%#%%#%%}%%%#%#&(23#%%#&-%0%('1#(##%#'##+%'*.:1}#%#6-+(%'%%#%%%}#L'2351&('%}&/N'(0(/*-%(%%}#'+&T%7.2}#&%&#%#36/5##%&%%#&#%%#))2%%##%&&'0~!#*+&'%1~!%).'3q?&%'1~!.##%6(~!+%%%(Gw'rT~!E#<nA%#jZ~!H%(~!42##~!*31&~!G%U~#)5~#`3~!J~!Z~%]~%Y~%C~!q~!u~#kz~%#~!6'~!D~!U~!?~#T~!c%~!G#'~%7|~!G~!J~!G&~#pb~(Df}#%}*&}#%##%##%##&#-}&'#'&%#.++}%mI,#,@&(}*%}*'%&##&#%##%}&0}#.},U},%}+%}&%}#%##&}B%(}(%}+%)})%##%#&}&%##%&}<%}>%#%&}*%}(%}9%}/%})%}*%}*%}?&}&%}3%}&*#%})%#%#)}#&#-#+*%E%%'%'#%}#*V##&##I}#&&##%&%#&&Qf%%))w/0+&%#(#.%-''''++++7}>%4'',##1,#%#&%##&#'##&#*#9)%&%}#*}%,#+P(%A&%#'&##wSD',9E00#y#@}(+}&%&>~!#~!X}#*}(&&}(&}(,%}%&#+&}#&}I%#%}%)#(},'%#*}4%%#%}(''}#/##(##),%-##%%)#&}(.}&%#&}%%}*&#%},&&}&%}#%*'#%})%}D&}&%}-&}6&#&}-,%}#%})-(~+`~,=?~I9'9%~!,#%})%})%}@%}?%}(~!?~#<~#pP~#BG~#=1#%K+~#?#~%;)~#A~#mF1~#A'~'X%'~#lR~#N~'N~#r~#m#-~#i'?%#'%~#B%##%,%#~#_%#0%~#]732~,w~2+#:&#%&'0%&>%}#>##F+)#%&&#(+_}4&}-%}(&}@&}O7Fdf0@+/v4}&WU##&/0#&'('B#%}.%}'+#%}#%%&#&%#%##+#&#)#6#'#.},%}c%},%#%##%&#&%#&~#>'*-.%##%##%}#%%}%'~#)D1}#%*&~#_%%'(~#S2%'.}#~#=##*'*-%}&'%'##&&~'E%.#&~#M4}%%##&'%#~#O1##%&#'+~#<B%##%%'%+~#;#@%}#&%#&&%#(~#H1}'%'##&&~#?A}&'~#D#%32}'&&&&~#[}'(#%}'~#;C})&}%%#%~#=&%,3}%'(#%%~#^'#&&)#%'~#Y%-~#d-%'~#^%%&#&&&}#~#b~2t*&'~&(~&@~0%~e~3}%*''0})&}+~!9##-}#%-hD*)1fC#%/&/fB#40~!+#)*4~!+~!K'&:~!/*7~!.#~!H~!L':~%x&~!H#~!*~%1~!I#~!+A~#p'~!F~~#-#~,,(~.Z~!V~%;'B'mq-W~!N~%I%#&&#&}#%},%%}'%}+X#%}#&}(%}'%}<%}#%}%%'}'%}:~![)9@~%>~#UA%-%##&~!C%~!-.9:~!1~!-^2/:a~!y,D*J#-5)/4~%23,~#G~!L1~!0X3`~!2+~!!0-~&E~!W~!o,>Y&]~%cZx_&~#O*9#A#'#+I'%#)~!0B*-5A+-((F&*M#)(-7-5+'-3a5Vi~!Y~!?+[)%3),ERHm~!+:D,VG.+)?fB%%*(%)'(#&80%1'8`K8?`+'Z#&O&'H5#*9)A%%5&3))0%39+.*7#()&&*=4@**L)<'_&*+..;(#*+)./&0#3)%')-8(4ixD(&.}%,('aI:,)%,k2231T)I'#/-W7,/'Q#.'Y24+h')37</31&83##&0#),H(?'&?/1##%#&&#%''-%&&&#(&''&#.-'%#%%(,')*'&#&#'##%(%(#%('#&##%%%%('%#%#%%#%#&%##h>w+v<ayvyvcg.uuhKr}g/v|g>u9i[~>g5uI~=RvdwEg;v/g;uk!!TTSx]@RT!U!#!@VBRUU!'UTe-d0c`e&gSdicedFcrdTaqb.kYcAohdYd@a3e+d}dMdtd.aJ#bqcK`dle/e.e'dwdPdodddjbEb}ogd^ofdpduc6j?l%d{drdqc)d7bacOdQ%T#Y)X.sR[yH>6Vyv3[xwLu>vo'!*.[yBacahoj>6Rew3[xqdZa#!a&#^(X-[yG>6Vyu3[xvg3sEr|g.u/Ri9db0T#^(Xa)!-[y;>6Vylg4wKs{JwNZt3@3r=c4Z([xlg;wKt!cpq's@v7A'*a(a+!-a#[y<3Dt?3Dt'>6Vym3[xmg9rxsNJwLZt4~?r?db1T#`-!(Xa,!0[yS>6Vz%NuQs.g4wKtnJwNZtS@3r>c4Z([y%g;wKtrdga8!a(!#&T*Y-Xa#!a0<or[yc3Dtq>6Vz43[y3JwNZtf@3s!Ju}!%Dti:pm3c_%X#tjB5pkd6q!r]u?voC'*-a.a2!0a&a+[yI3DtI3Ds~3DtH>6Vyw3[xx;:s#~<5pKJwNZtE@3r~d`a)!a2T#a.(!+U.X1[yT3Dt`3Dtv>6Vz&3[y&g9rxwzcxstPu.<rAJwLZtT~?r@dZa%!a.&^*Za(/Reu[ya>6Vz23[y1g3sEr}wkg{NuQRg{ci(U#5@b`~,cg#U(2WnH5wugcRh7dX#T(Y,a'Ta!!a,[yZ<]mj>6Vz,3[y+Pv#5ReZKu+=,%!H}7ABwkaS?Rh:BcW(X#<]mrj:ubv/ARekdg%!(!a.*Ta(Y.X1!#sP>Rl*Dt6[y>>6Vyo3Wf*jOvuumvuRgRJuq*!:9<B@bX~3jVv&v@s@5Re[d/rQt{uAvo&a&a*)a2!,0Wf!3Dt0=Bs'>6Re}3[xy~<5s%JwJZt1~Gs)c;&!#2sJkNuXvzq7rxu,Re8dka4!a8(aEZ+a@Y.X1Xa)[yd=Bs(3DtP>6Vz53[y4cX#X&Re:avRe9~<5s&JwJZtQ~Gs*i^rzvdRg+Jv{%!2sbB@bX}kdga,!Za?&^*T1/!a'Dt+[y6>6Vyf3Wf%g/u;s4hGu6?Rh-JvZ,!c%#&RoX54Rivj7uyvf8RgTKvZB%*!2sGh<vu5Rgq<=C::9bb~#dZ#T&Ta6Y.X*Dt>[y93Wf)coZ(T,6VyifluvRgC@95@B@bX~/hFu34cC#T,k/unq8w8Q5RkUklwQuzunq8w8Q5Rk8d/rJu?v8w9)-&!a0a;a&aIWejg3sEr/h1s<DtDJvyZqY5aws3Jvy!&Wei~Hr1:au5@Bag>23E~5c:Z&bX};kKv?w&unuVu5Rjc;>bs)#~@:Rh.=ay<a]C;b`}Vd6s/t{uAvoaxa()!a,a7%-a#a2Dt,[yF2Wo[>6Vyt3[xuNuPRi&NuPwpi#RoWh?vf8Ri%Jv]!%Ri:KvxD!.'2WeAjZu`q9rxu,Re7woeAg-unLq(qA_/*2Wg_g3u5q^9:4E}/jTrxrzv=Wkkd~0UX#^^Xa-a1a5T&a=U1a'*aEa]!a*aPaA-adok[y54Rn>;:p3~Dp5g9rpsFNvZqjg3uJp4~<5p0Pw;5qlJwNZt*@3p1Pw:5p/Ou!5p2JvG'!6Vye=<qnJvh_[xhg3v,Rh3kOwOw-sDuev/Re^dha[a%!%!a+#Ta7)-5TaCaO!aka!a)sf[yb2>Rl!9ARiq5E}Qg=ucRkBE|oJrJ_@Wk~@Wk{JrJ_@Wk|@WkyJrJ_@Wk}@WkzJvO_[y2g-vMRmiKuYC!)&>Ri;>Ri<@3RkNc](X#@9Rk=g5vuRmhKvDB!+'=]meg3u4Rmgd)#Y'Vz3CARmfd`a+!%T'!+#Ta1Ta6TaM-sTDt9[yA9sYd'%Y#s[[xpj:ueunaXRgEjRq,v-vuqdd2'`#6Rev<32@5>:2<E}5xIo9a*X#Y(;5RePJvD_g>vyRgNj8w)v8<wggs:RgXiZt|vjx,hSq3ah!-(~@:Ro/Ou!5RhWj^v(pyw8unRhUdx-UY#^Ua.a3a70!)%UX1TaDa)'omRiRRhE[y:3Dsz=Br,>6Vyj3[xkg6ruwjcqsrPw;5r*Ku]D'Zt-@3r(~?r.i[vwv]dU1a--U#`a4(g/vsRhPOu!5RhLj:rmu9Wo!~@:wdh@g/vsRiTjXuvvNr}:RhBj^v(pyw8unRn]dz1UYa'a+^Y(!aETZalaRY.Ta?a4[yDJw1!#qLsW>6Vyrfzq-pLflpwRe|Js>%!Dt@3Dt&Jvy_[xs~HrnjMuwpsw'RecKu+D#'!t<~Grl~?rjg5u-x,gwp{ah!-(~@:Rg~Ou!5Rh'jXuvvNr}:Rh#cW#X/c;&!#2sLi[v7u7RgpJv)(!iLrxu,Re6j7v@s@5Se[e7d`aW!Za(a`T.a#!a3!&aDa-!9)Dt_=6s+3[x~~DR|h~DS6avhGun5RkZj3w)v-]mkKunB!&*]kb97R|i<ARk<c:Z(6Vy}Juh'!wziMRoS:F|vkLuauJv5vtvQRh1d='T+Y#VyO~DR|jcF#T'7R|g97R|kJv3'!ay<Rj,Jvh&!:ReXcsa6*a+#a#_aIRf9aLRf?c,Z&Rf5Rf7c.Z&Rf;Rf>cQ#%T'p-Rf8Rf=ct#%'(*!,p,Rf4p+Rf6Rf:Rf<d~'Ua%U*^UYa(!a,-!#a4YaTalaEX0a8a<Weo3Dt/3Dsx=Br93Wen~Dr;~<5p<JwNZt2@3p=Pw:5p;Ou!5r3c7&!#:p>3Ds}KvGB)_6Vyk2sM=<r7x'eovA(!hFu1ARf}cV#X&@r5j6rvwQa^Rf3c=Za'wkghJv__g;unRggA53B9=b^}%j6uduo5Jq;!(hIv%2Re`Ou4ARe_e%a#^^^Xa&!a*a2!&a6YaP!*ad!#a:aE/5Rn?[y@>6Vyp;:pE~DrY~<5pBJwNZt8@3pCh=rt3rWPw:5pAJup_[xoNuPpF9c!#'45pD5ARn)d8#X'X*3@rU72s]h>v<<sSjJpqvewOJq/(!hNw'5ReBk0s2u3w/w'5ReE5@Jq.!a+JQ!&WeU23d(#Y&RjG5]jBk!u7w&u0udARjEe#+^^^Ub#!a2/a`Z(agT1!a-a;|@TaG!aS[yV=Re~fow'RguNuPRe?bz#'>RoUWeL>:Cbb|?JwPZtVg6ruRmzJvD'!6Vz(g/vmRh~Jvy_[y(g9voRgyx*cy(#2>Ri2B9b]~9kIw9u7rluJu3Rg]dI#a%UY'@=p%CAx.gQZ&RhwwygtRm{x5g_Z'+ABqR9Woa=Bp&dV#^*Xa'!&@o{g4v]Rk;Jv{!%Rk[wkkiA5RkiwwfUB=x,fUuqC&*!>RfTg8v0RfV~ARfSd;rJsAuAv9wR'ae+/aO!a@aza/a#[yQ@Wg!2Wemg3sEr0JvB_g>uvReWg2v+Re=KupB_+[y!2AbY~-~Hr2AJwD!(h<~El>h<~El?Kun@+_:9b`}Kg-v/Ri3g;vtwyk_9]k_d=&T#*U.6qh@Ab`|K9:H|CJv[!&3Dtex'fDwC%!Rf[9WlMd[(^X,!a%Z06Vz!@WgBg=v~Rgvg,QRe@awd,#Y+jTv|Q~EfWj]uNr|~FRfXdy#Y&^Ua%!aO.!(a)Ua;=!a@aKap!a-,a!Ta]a[rSa]p?[y82sK=Bq~;:p:~<5p8Pw:5p7d'#Y'Wf(;RnRi[u4w&RgJJvG'!6Vyh=<r#ijuuv/sIKuYD'ZtG@3p9~Gr&d2#`(g<vtRgFj`u5w&rqpxRf2CJuY!+:wfnTOu!5Rg}jNs1ucv&RfwJvA!&3@q|BDcC#T,k/unq8w8Q5RkTklwQuzunq8w8Q5Rk9dga#!a'!a=#a0!:+Tb*b@aO.a4!aba8aFJv^}?!VyR~Dr<g;u%Rn.~<5p[x'e`wNZtR@3p]Pw:5pZhNvjBp.woe_g5u-r4JwF!%DtO3:ooc7&!#:p^3DtpLuGw(!+%)Dtk6Vz#2sd=<r8d'#Y([y#<x3gJt`w@!)%}MRiowzikRij=]ilxAf3,U(#B2Rf#g0v-Rm[ck{`U#]giKv3>)!&6Ri154s,KuGB_%@r68r:dJ|t`#X(9<E|u2@H|rx3gJu?w'!+'1Nu7Reg4=H~+9<wxgY95Rm]xLggZ-`(X}U2:Ri4h<uOawRmsJv__5@bb{jbV~3dka#a'a]!,#a+U=a>b6a3b%!/aKa/)!arwve^VyJ;:pR~DpTg3uJpS~<5pOPw;5qmPw:5pNOu!5pQJvG'!6Vyx=<qoJvA!{~Jup!%@qk7Rn/KvyD!}''[xz;>wkh'?Rh,x8gyt`w5D!&),(SgyccRgztJ@3pPB5p#d'(Y#<]mmifubw&RgoJvE&!82s^JvF&!8Rf,ADb]~;x=h'rNu]vK!,%'*0RnORh)4Rh*AqQg-vaRnNg;wHwkh'ba~4cE#Ta*x3gctyw@'!+%RnFRnD<4Rn@hFvK5RnCxWg[#`&a0Ua()`1Rm75Rg[c]%X#qi8Rg^NvdRj>BwzgZauwji7Rm6A4wgg]d1#&(*,.0a#Rm;Rm<Rm=Rm>Rm?Rm@RmARmBe%#^^^Xaea?aC/b+(,!a+a#!a/!>a&Ta<aKbD!2wphBRnk[yPw}hE|.=Br-3Dtm>6Vy~g6urRf.x,hPrNav!%'RnqRo%Ro#Nu;q[Pw;5r+JwNZtM@3r)d'#Y'Weh;xChL#`&RnmRnoKu}>%(!Rne~Bs-;2wjcussJv+'!aYSO}6@B<5?ba~8LrNvj!.%*ROwungw~ng~:9;Ri^>wtnig;wHRnixDh@|(UZ.x1h@|)!#:2<H|*xHn]#-UX'3Ro)z=iT}6ARns=Bwsn_wpnaRncw]aR(#UXa&Ua*a/=]iPd'#Y&Ro'WnXf{QRm2hNvj]nZd`'T~&1`{|`#9b]{}c:'!#Wl{>@=be}]?cl{{U#:5Abb}Jds#^YaF!a*b4a#a3aPa>&Tb!bH!*a_!Eau?/a&RjY<]gj>6Vz*;:pe~DrZg,QRj1JwNZtX@wihspcJvZ&!VyX9WmOJu|!|N2WmHJvh&!]ht~Bpbcn&T(!#RmQ<s7Nu;padH#X'`+WmJ@>RmKCARhnKup=!)&Wf+:RhqNuPpf9c!#'45pd5AwghpARn(Ls@w!%,)!RmP@Wfe<E|IJva!&WmNg8vsRmLd`*.`#Y'Xa!axRn*]hrA8Rhug5s@rXg8u!RmMd8#X'X*3@rV72smdI*#UY&RmICARho~GsgxVgd)Ta'U-Y&Xa!T#RnEWnA@Wffg1uDRi0hFvK5RnBxGnG&#`%owp)@wsf+bX}Ze-*1!a*^^^Ua|!#a.aq&Ya2!a>.a6!a:aO`aJDtL[y`@Wg#>6Vz12@wzoYRoZNuPRi!NuPRhzg=ucRi,@=b`{Yg=ucRi-ACJvB!&Sh[ebSh]ebi`wUuFRm4Jw2_[y0JvB!.<Ju(!&SoG}6Shd}6<Ju(!&SoH}6She}6Kur@._g5vHRieJvx!{L2G{Kx6gd'T#?Rh82Wi5cZ#X(g1w)Rm5dW-Y(Ta#!a)!#aYa=wnfE=su2>>bU{0j9udv:<svj8uQv-7RgHdE%#^'sq9sp=>Bb_{TJv`!&g/r|snj6v(us5d,#Y(56H}[978H}]Jw5!&g1rushJvB!+j;v{u5?zDhd}6}bj;v{u5?zDhe}6}ce*#`(^^^a[aea!=!a6a*aoXb1a.!aAbL!b>,b'aL!aV@Wf|2Wlg3[y/JwNZt^@3piPw:5pgJunZou3@rsJva&!Vy_g<v~Rm#JvG'!6Vz0=<r{Ju{%!:pj@WfsiXuJu3Rm:JvZ&!WfA~Bph@c4Z&Dtwax5rubx(#:awRk1@d,#Y&RfjRfid1#,Y(@Wfp2Wlrg5s@ryKu[@!,'=]ig9wlk?Rk>g5u-rqJvy'!@9RkQcH(T#=>Ri~@<wkj(Wj(KuZB*!&<7rw@9RkRcH(T#=>Ri}@<wkj)Wj)dg(Ta2Xa9X#`-!a*CARhg@@=I}d9x;c~#X%so=<sj>2@@=aybb}XjWv0Q~EfEj3vLv;<d,#Y(56H}`978H}_dgaPaFa'a/!#a3Y0a_a;a|!1(a7-[yE3[xt;:pJNvZrrg3uJrvJwNZt=@3pIh=rt3rxPw:5pGOu!5rpJvG'!6Vys=<rz@c4Z&Dt(ax5rtJvZ!&~BpH@wsfNg-vaRlNci*U#=<wei<F}a5@Jq.!a*JQ!%@qZ23d(#Y&RjH5]jCk!u7w&u0udARjFd/prq=tyvpaEa(a:.!a1aZ(@@=I}:9wpd%=<sX55w_h}@@=I{t=ay<aU@@=I}T=ay<2@@=I})?C9:9au@9Cb]}DP~=x-fAZ(2Wl1=ay<aU@@=I}>5@d##Y+jTv|vV~EfFj]uNpn~FRfGdgaK!Z2&!a8a-Tb({E!acTbM*!a(DtY[yYd'%Y#sl[y*hHvh>Re5x2c{Z}.j4uCvcawRiMd+#X+_x&d!},<5RkX;2Hzw@x,gavfB-!{CcF&T#Roe;RodwWbBg5urRgaKvHC*_6Vz+<4opieuew&Rmq@d]&Y)X,T#X0Rh}<BqP=4qS9:ReMg/ujReNJw0!/<Jui%!bd{kawwnemRelAxUa?a3#*.&UX(Ya+a/RhvRnQ<o}9Wmtd-#Y&RgSRmw9;Rmxay=Rmyg-vaRmuxEhSrNu,v-voC!%(aR.a(a7+1Ro1>Ro5CE{A9b]{@;5x#eO{:g;urRi+KrNA!%(Ro3>Ro79;Ri_Ku@>{;&!x%gX|{KunA_+g5QRj/g3u5Rj#g>uERj%wio/xRhS&!,!#^1U}wba{8>>@=be}qC@:D5ba{7Ku+A&!}x?ba}t>>@=be}se(aA^^^Uat!b0#{pa+awUazbGa#aLb9bgaWac'a5TbS=Br!d1#`%scp_Jvl!#rT>Re0JvX&!VyN=H{Fcm#U&:pY=ReaJv2&!]h0=]nUJvG'!6Vy|=<r%JrM_=]h2@Wlud'#)U'Wf'b]{i=]h/Jvh!&~BpWg=v]RnMx+ny#'Nu;pVwjnu=]nwxJnx,T#`&Reqwjnt=]nvieu9vrRjLLuYwP(#+!th@wih5pX~Gr'g5v/Rh4KunA'!-CARnP@wwiN:Rm_9x'cvw>!|l=<saKvAA!0&3@q}>w^e1bp#&Re2Re3BDx7gH#T|f5H|eKuZ>!%(:qNAH{]Jv6!+3B2B9=b^{X<5<B92:E{ZLvhwA(a;a%!igQuyRmad+#Y}m@3Rh5d8#X'X*:AqUAHzmaxwbh<aXRnVcF}RT#Nw&cj#U(BWnug/vsRntdka)(a3+.Zb7aYYan1!bVa@Xa}[y^@b[{G=H{+hFu73Rj&Pv#5ReQcK%T#sig1v{Rj'Ku+D#'!t]~Grm~?rkKuMB!01d5#`'Vy.ta3Dtu~Hroc8#'{^45s85AwZbP&!#Rn!wghxWn#KvEA!)&2RlA2RlBx:h|#(T,=]j09Wobz>x]z/@awRoTd+#Y(az]hFhCrm4d,#Y+jTv|Q~EfMj]uNr|~FRfOdCa!Xa9_X#@<plJvf!%b`{(9;Rgwc;.!#2x7cw#T|UDb]|T5Ju={(!=@E{&Jv)&!Ab`{'awJvf!~*>>@=be{#KuY>!+&4Ezyi[ugv&RjIdea+T)#UXa&T-T&a!Rh9auRmW=]kLg5vuRn+g3u4Rn-Ow6ARn,hHus5xNk?#UX(U~)/g8v0RkD~AwkkF?Ri.OuNBwkkA?Ri/d|a2`a*^UYa.!aBTZaTa'Xa;!(!2!-a#b2[yC>6Vyq3[xr2Wi?g1rusVh%s?DtF~<5rbJs;%!DtBfswKtCj[uvuSsEu3RgVx3o:u+wN'*Zt;@3rd~Grh~?rfg8w)Lq)qE&-a%!>bI|`jWv0vV~EfCjTv|vV~Ef@j]uNpn~FRfBcK#T']gWNu7x,k7q4ai(0!hHv8<RhmkMu9vrsBuev/RhlCJvB!,g<v{wchh~@:Rhji[vrv{wchi~@:RhkdS&a5UY#Ta!RgPwwiI5BwciI~@:Rh`x'iJvj'!5]iJPu8Bwch]~@:Rhach)U#h3rp]gLh@t|Ax,hTq3ah!-(~@:Ro0Ou!5RhXj^v(pyw8unRhVd|)`,^UYas!a?/a2Z'a^Ta{Tb7Ta(a#!a,Wf&9sZ3DtAadamov=Bqt3[xig8vsRm~>waiL2b`{QJv*_Ouv2qgj<v]v2BqfdR'X*X#Y-@3qr~Gqv~?p6hHv-]glPup5Lq+q?_%*b_{qF{n9b^{rOu4ARhpKvCD!+&~Bqp:5Dbb}nwoiKl&unuTuBv]v+ueunaXRf0=Jvh!0nKufu8v1w&w7q%w&uHrz:Rgnj5w,uxDJq/(!hNw'5ReCk0s2u3w/w'5ReFd>Za&!*UaA=<wkgsRnSJv^!%Refifw3vyRgOKu_B'!,<]gkiiu:w&Rh<=C@a^<B57@2F{[<B5@aW:=3away9A5aW=<B=C@a^<B57@2F{Ie-#`(^^^bCara.b8aza6!/bZ,!adTbnTbOb+aFaS!aAT9@Wf~2Wli3Dtl2@d,#Y&RfnRfmJwJZtN~GqyJva&!VyMg<v~Rm%iXuJu3Rm9Jv[_=]ih9wlkDRkCd1#`(@Wg>2Wls3cH#T(@<Rj*=>Ri|b~'#23s9h<~El.d'#Y&Dtxi^rzvdRl#d*#U%(o|B2s`hJwSaxRmDKv4B&!1:Rmdd5#`'Vx}to~Hq{x'f1v3(!BA5ba|bJv_&!Wfug1v]ReIdO+U/Y#&G}-8wze=Rh{g1v]ReHg/uQRf/by#)ibQwERl/cH#T(@<Rj+=>Ri{cNu+vlax-!(#a0qa9<Rii2;;bU{H;x<i=&X#Rk`<4wwi=C9H~8xAI(Y#<azRi@45wXI<B9;5bb~7dL(X#Xa(+!aL6Vy{g5QqOau:5au2@ay547EzbxOcU(UX-T#Ta#:Cbb|A?wjh/b_|SOw6ARgtihr}u7Rhy<d1#T)X1@@=I|~=ay<2@@=aybb}Sj3vLv;<d,#Y(56H}A978H}@dGpvs@uAu`vcw9*!aFa+ai%(b!aXa8.a?a[ozWey=sU2@G}Nch&U#Rf_WexKu+D#'!t:~Gr`~?r^j]uNr|~FRg*j^psurwJt|RmcKv)@&!)7Rkv~Br[@wxfO:Rl3co#U'6Rezj_q#vIuavjRltwzeyh@vr5JqD0!>aY?C9:9au@9Cb]}9cl#U*5;5<H||jbuus1ucv&Rfvg1v~d/pppzqFr^a--a~!aMat1(hFv;Wiz@@=Izoj5uuv-7Rix~Cw`fk2WlVcZ#X,k)u3vWs@u2]ktg;wEx'fBq(_2Wg/jTv|vV~EfoJv]!15x'hzqG!(P~EfU~CRl_j6v(us5x4i-#T(2WmZ?C2F|d>Kq<aj1!*jTqIsBv=Wl`~Cw`fi2WlWj`v0u*~>RlR=c>Z,k#u3vWs@u2]kr<c1Z+jTqIsBv=Wla~Cw`fm2WlXdmb3!a{(arZa`bkTa%TbQTa-a9+c'!aM!/[yL=Bqug.w'RifhFvyDRj.g>vgwyk^9]k^Jv3_@WfbAARkhJw2_[x|JvB_wkoIRoKwkoJRoLd'(Y#<]gm=<9<H|yd'%_X#skDtb3awwqkgNulRkgdB#^',9:p'hJwSaxRmEBwVb8@4=H|qLu+w50&!)@3qs~?pU>Awwn;;Rn=c:Z'ARn<=<qwKvC@!/&~BqqJv6!&]eVb^z^xRge'/a%+^`#Sge}6<4Rn3=]n0Pw2>Rn8Jw0!&>Rn:>Rn6cY#a7+!a&=<wkaNw~h3z_c5Z{=wjh#=]nLKv^D!&)Vyz=bW|swYb<WetcG#T(2wxa@qVx@gD#Y&b^|V5JwG&!5bb|pg/w&RgD@x=kHs=uAvn!a%%/'+RmSRh694Ro`g-vaRmRhHv-]mlxCcS#`&ba~.5cD#Ta)P~=d,#Y(56H{>978H{Dd_#{2^Y%_+qbbb{6g3sERhsbU{?dfa.,`a(Xa<!aiX#(55RiG54RiHcI#T'WiU3RiVNvdwtfcRlKNvdd,#Y&RlHRlExQgf.1*^T'X#Sgf}6Wn4=]hfPrk>Rn7Jw0!&>Rn5>Rn9Lunw?&a2!,5<oq@@wqfdRlJj5Q~=d,#Y(~ARfcOuN]fdDKw;ay(}i!547E}j?cI#T(@5bV}iCbV}hdv(^^Tb?a40,b##Tbo!a*bR!a<b|a/!aKai!aU[yK=]o^g:v>ReGJwPZtK<7Rh+h<~El,Pv#5ReR@awwxjCg,ulRjDJv6&!]j!z?aQeeg>w=Sh<eeJw;!&axEzOg,Qosc!#*:wkeJ]eJ>x'h-u(!%Ro.w~h.zPdNZ(X,Ya![x{;9ReY;wkgxRiF:x?ap#Y&RmUg<s2Rkod]+UY0TZ'!a&A9sw<=bczLNvuw{gqzNhJwSaxRmCKuLay!#&s_Rf-55b^{uJvZa!!c%#(55Ri654wmiu5RiuawLu,vp!+}^%b_}Y9;wkgxba}o>A9:=b^}zKuh=a''!3awRk3c*'!#aHRk6c+Z&Rk5Rk4Jv)&!awRjSawd9*`#0?C2@EzMj8u<uJ5RmbjQrquJu3x,k>uq@_+=ayb^|W~ARkEOuN]k@7dhzV^X/X&a-#zRzSb`zXcJzTT#2WkVKvDBzW!%FzY9;5bbzWjQrquJu3Jw3%!b`zU=ayb^zQd:#X(T-a!6Vyywxh}=b]{Jg=u1RiAdGp~qHtzv!w(wA+a+a;<!aJaYai'anasb(=azRmV:Cbb{MLq2vb!%')RjuRjrRjtRjqx3jnqCw3!%')Rk(Rk+Rk&Rk)Lq2vb!%')Rj{RjxRjzRjwLq2vb!%')RjsRjpRjfRjex3jcqCw3!%')Rk'Rk*RjkRjl9<CbbzfOu4ARhxLq2vb!%')RjyRjvRjhRjgx=joq*uKvb!%')+-Rk.Rk%Rj~Rk-Rk#Rj}x=jdq*uKvb!%')+-Rk,Rk!Rj|RjmRjjRjidAq&qKs@uAv8Aa.'*-a@a&0!aM@a5[y73Dsy3Ds|3Dt):wxgI2sHJwJZt.~Gqxwsf0ikrzt}Rl0Jvy_[xj~HqzKv_A|D!&WfP8axRoVcf,U#k(v]v+ueunaXRf1Ju}'!g8u#Ri=jQw!sCunLprq>!,')~<5qeGzq9F{W=c##%s5au:5aU3CBE|;d4#X(D!a&6Vygx(b;#(=]ed?C2F{N<capoq2r[a&!aPa9,'Pw;5s:@@=I|,55w_h|@@=IzcP~=x'fCqB_2Wl2>aU@@=I|1OuNBc1Z+jTqIsBv=Wlc~Cw`fl2WlZ~AcTa%!Z+jTqIsBv=Wlb~Cw`fh2WlYk+uNqJsBv=WlSg,u3dca3#UXaMYa)TaB-=cM|7T#<bI}l5@B932:aV2G{BOuNBJq:|M!5Ezt=<B=C@a^<B57@2F{v>cB{/T#=ay<bI{3Jv6!a.6BKq0ah&+!5E}HP~Ef{978BaU@@=Iza<7d#.Y#978BaU@@=IzH~AJq0!(@@=IzG978BaU@@=IzFe,aU*Y&^^^bvJb,b:bFad!a,c2Ta>aL.bo6!a#CbTa'T#Re{2Wlh2@G{yg6t~Ro_NvdRfticuRQRllJv3&!x&c|zs@Jw3!%RflwpfkRlpKuL;%(!Re<@G|C2GzdhIvuBwgjAg-u0RjAKQB%!(GzZ@G|5NuuRl7d='T+Y#Vy[g<v~Rm!==G|>JvA!)@wma=]m1ifuaw&RmnLs@vT'!|/+[y,g:v>ReTJw1!#qX=x!eC{bLu+wT&)ZtZauq_~Graci&U#F|89:r_Lupvq!.)&2RlG8RfaC=x!eF{_h?rpWlmd&'!#X|&]k::xJey#`'T|+<E|&2@H|%dE#(^,g;u.RiEg6vjRiC9xCkA{O|zY#g=ucRmXKs0@!&*@G|m@awRknJuh!,3d(}gY}eJvj!%Rm):Jw3!%Rm+Rm-Ls0w(&!a(a#@b[|6cZ#X'7RkxWgAOu4ARn'dH'U#Y*Vz-Wm'CARm}d]*#a%^a*T'aK!a<9bV{PC=p*Jw4!&SgxcbB5r]idw(wBRmF7xFkt#&`(Rm/Rm8E|!JuY_9:Rl5=wrgr2:bbxd@xXfB(a*#T+!.X0X1Ta/a'T&RlDRfL>RlyARl9b[z[>RfZ:RlL:RfRwlg/ARl;9;RlxKv,A/!%7s69<74=BA5ba{-8Bde#`a<XaKYa1,a'P~=wxfB2bZ}}?C972@@=I}r8@55B9;5bb}G978B2@@=aybb}3j3vLv;<Jw3&!>Rfk=ayb^}4~Ad1#`*@@=aybb{w2@>==<bbz]dx+UY#^UaF!a9!bB'Ya1.!ajXa#%olRhD[y=3Dt#Ov5BrHKuMB%!(Rf^Wep~HrJwkiQjKr|~FRg)Ku+D#'!t5~GrF~?rDdV)UY,Z/_7RkuG{<~BrBg,rlsO:235B@bX}|d?a1!#`(6Vyn5@d##Y+jTv|vV~EfIj]uNpn~FRfH7Lq2vb1!a9-978BaU@@=Iz9978BbU}#~AJq0!(@@=Iz8978BaU@@=Iz7~AJQ|}!978BbU}!JvkaK!AdUa21-U#`a+(g/vsRn~Ou!5RPj:rmu9WhOjXuvvNr}:RhAj^v(pyw8unRn[kPr}p|u7vwv]RiSBd;pppzq@qHQa?(b.!a.a`@.|xa(hFv;Wiyj5uuv-7Riw~Cw`fg2WlU978BbU|wOuNBJqG!(P~EfD~CRlQcZ#X,k)u3vWs@u2]ksg;wEx'f@q1_2Wg.j]uNpn~FRfqJv]!15x'h{qG!(@@=IzK~CRl^j6v(us5x4i,#T(2WmY?C2F{1>Kq<aj1!*jTqIsBv=Wld~Cw`fj2Wl[j`v0u*~>RlT=c>Z,k#u3vWs@u2]kq<c1Z+jTqIsBv=Wle~Cw`fn2Wl]dn1#c(a(b^a2!b/bAT(bj!aDa7bu,a_a{c0!2T0g:v>ReD2@G{42@G{5~DpM~<5rc=Bx6i>{RT#RnI@zCx]y]z:2Jv[!zr5Awyk]9]k]dD(Y+X#6Vz.g=wKtgwhaCwgmTWj2Lu,w%_+/[y-B;b^xeg3u3Rj-2@bX{*KrJ<!+'@Wg(g?QRlC@Jv`!%b[zIwsfII}8JQ_@w|kW|=Jv(%!AqcOuNBJvEzh!bYzjLs@wP#(0!oy@>RkdJwMZtc3Dtd@BcG#T'9bWxg2@2Fznd*#Y+;2x'c}w<zizixNgwa#Z'U+!/!a'!a+w~g~z6wcn{Rn}wcnzRn|5Rh%=]nJg5vuRmvNvdRlvcprJu}w*az*a#!%.a.'Bot9qT]kj@Wg'ay2Gzv@Jv`!%b[zEwsfHI}1;ck#Ux`<Cbbx_Lu+w!a&0*!wko*wwo,So,}6Juqxf!E}PigQuyRm`d3(`#8>Rn%:A5B;bZ~%KvhCa!a2!x>k7#Uxb@b{#xaRk7Jw0!)>wwhlShl}6>wwhmShm}6CJvB!.x'hhvj{!!5Bwkhhbaz}x'hivjz~!5Bwkhibaz|xEhTrNu,v-vpD!a%&/)a3a.,%Ro2t[CE{)@3re9b]{%wjo09:rgc:Z&Ro6=<riifuaw&RmoKrNA!%(Ro4>Ro89;Ri`dSaL'UYzxZb)7Rka3xRhT&!,!#^1U}vbaz{>>@=be}yC@:D5bazzKu+A&!}{?ba}y>>@=be}wxBh[t`u~vJvr!%a!a()a,a0a4RoC=]o;Ju(!%RoGRhdwjh`=]oAg>w#Ro?g5vuRo=NvdRl|Ku]C.!&;RoEJvB!%RoORoMBx'h[v+_?w~h`}~5?w~hd~!xKh]oiptu-utv.vp!#%&a30a@a'a+(a/aOp(o~p!RoDJu(!%RoHRhewjha=]oBNvdRl}g>w#Ro@g5vuRo>c[#X']o<CauRoRAd-#Y':RkpauRoQKu]C.!&;RoFJvB!%RoNRoPBx'h]v+_?w~ha}t5?w~he}ue!/UbhYacXaW^Tc&a;b:a-c/#b&aja1(!cL+!bKbt!bmcRc9aIc?8[yW3Dtt94Rg`Jv}!&SiRMzBhEebShEMNuPRe>x7gL#TzuwjirRipc<Z&>on;>z=h-MSh.Mwqczx'a7vj&!>Re4@=ResJt__NuPRi*NuPRi)j]uNr|~FRfzKrJ>_+@Wfy@Wf]2WocKrJ<!+'@Wg%g/QRl@@Jv`!&awRl<wsfFIzgLu(w*!.*&ShBMwvhIRhI9;RhNx1hK'!#Sn]Mx1hK~0!#:2<H~7cNu+w7D*'1ZtW>Rn1~?rOc:Z&Rn2=<rQ<7wjh&=BSnLMc]#X(6Vz)w[b=a!U#9wzgMc3#&(RgMRitRis<x,gKt`ax!&+SioM=BSilMc3#&(RgKRinRimKurB,!&SiQMzBhDebShDM6BJQ!(P~Efx978B2@@=I}WLrJw!!,a*&@G}O@9wkibRid@@x'fKwC!&SlDMSfLMjUv~Q~EfKKv3@a+!(hFv-]mpx/hYZ(C5RiWz<o/MwkhY?So/M@x,gbvfB*&!SgEM:SoeeehFu3:Rgbda(,^TZa)X/7Sg[eb:2RgI~BrMC@wgkc:wwkcRerx3h(uUvK!&*,SnOM4Sh*MArRg;wHRh(x=h;rJvPwI!a4',a'0@Wg&=BSh/Mg>w=Rh=g3w*wwgGRgGcW(X#;Sg}M2Gzk@Jv`!&awRl=wsfGIz`dKZ*T'Y-:RhR7RhQg5u-p`j6v(us5d,#Y+~Awkia?RicOuNBwkibba}Ld6p~tyu_vbAa'a+!a/'a3aEa8a!>Sh,ebJv{!&Sh@ebSaReb9;SgwebNuPRi(NvdRl)NuPRi'hHu^<Rm^Jvv_@Wl(g;u1Si/ebKu'B&!*Sh?eb@Wl'z@aPeb95Si.ebcpputyvjB)!,&a+0a%ShAMWeK@G}C@WfJ9;RhMwvhH9w{ia}ix,hJvRA1(!zAn[MRhHx1hJ~*!#hFv(BSn[MBJQ!(@@=I~'978B2@@=I}2db.Ua<'X}+T#a0XaG2G}E;wkg|wuh!Rh!x,hZu,@)!&So0MVy)C5RiXACJvB!&5RiY5RiZg8w)cG}*T#2@bU}=KsA>(!a.3wkhZba~(x,h^u(A!&(SoCMRhb5Bz=h[eb?w~hb~6x,h_u(A!&(SoDMRhc5Bz=h]eb?w~hc~6e)aA1T#T,^^^c-bMb&blcPaP(a/!0!bA=b5c@a(!bfbrc#2afwmhARnjwchORnp2Wlf3DtsNvdRl-2@wpa<]m0bx(#:awRk2@Jw3!%RfhwpfgRlnKQB%!(G{V@G|'NuuRl6d='T+Y#VyUg<v~Rl~==G|<Jv+'!aYShC}6@B<5?ba~8@Jw3'!g2QRljhLrpWlOd+#Y'g.w'rIg>w*wgj@g-u0Rj@Lu+wT&)ZtUauq]~GrGci&U#F|39:rELrNvj!.%*RhCwunfw~nf~:9;Ri]>wtnhg;wHRnhx3hDs@v~!/+'@Wfr@9RkSNu&Rlo=@<5GzoKs0@_+@Wl+@awRkmJuh!-3d(}pY#qWJvj!%Rm(:Jw3!%Rm,Rm*de&!1U-U#`)Re;@G|.@9Ri82@wjfvRlq=@<5GzpLvOvr!).&2RlF8Rf`C=x!eE{.Jw3_g2QRlkhLrpWlPde(!#U{s,UXa*Ta'[y'g:v>ReS;x0PZ&RnlRnn~HrKJw1}f!=x!eB|2w]aP(#Xa&a*Ta.Ua2a7=]iOd'#Y&Ro&WnWg;u.RiDg6vjRiBNvdRlzhNvj]nYJuW_2Wm3x)kFze{9d])!a.!,Y01!#&aC!a3RndC=ox~BrC@2b^{pg,rlse7x'ksuq!%Rm.E{xidw(wBRmGx9o+)X#wwo-So-}69:Rl4@xSf@a#XZ'X)X,Ta(/ARl8b[xc>RfY:RlI:RfQwlg.ARl:9;Rlwdn'#^XafaQa1X1TaHTa)@b[{zcZ#X'7RkwWg@Ou4ARn&x)kG#{,g7u/RkGdH'U#Y*Vz'Wm&CARm|bx#(A]gUbUzJj9Q~=d,#Y(56H}l978H{U7d,0#U*2>ABb_xZ978BbU{e~AJQ{g!978BbU{hxMh?ad{oUYZ.x1h?{l!#:2<H{mx3n[t{vl!,&a%3Ro(z=iS}6ARnr=Bwsn^wvn`Rnbd`*T}B0!#^X'BG{c9b]{a>>@=be}F?JvS!&BG{d7BG}(Bde#`a1X,Ya@!a'P~=wxf@2bZ}I56B2@@=aybb}08@55B9;5bb}<j3vLv;<Jw3&!>Rfg=ayb^}&OuNBKuLA!)a!P~=x#fD{f2@>==<bbzl?C972@@=Ix^d6rSu,v7w*C(0a)a6#B+a%!sQ[y?3Dt%3[xn~<5rLOu!5p@Ku+D#'!t7~GrP~?rNKvlaya7'!h+v-5qMg=t|cd,U#5AAaa5Abb{S@52B5@a[@52B5Gx[iXueu;d<#`a(!/549C;ag>23ExY5@Dah89b^~689Jv)!~2b[~1Lv'w(%*!a#bX|aPrmawRe]keu7uhv-q6rxu,q`xTo]/a5aU!bNaDXbi!b-!ao!b<bwA!#5@B932:aV2G|:d-)Y#hJrL>RhG<7@C5<H|_=Cau:5aj5@B932:bJ|ng>vIbs)#?C2F|9jPv0w.vISh-MKvUaz(.!9ABbb|[5;5<H|Eg>unwfh;9:4E|YjQsBt|vjx'hYq3!(?C2F|J:2<BaY?C2F|GOu!5x,g|p{ah!-(?C2F|c9:4E|OjXuvvNr}:Rh&i[w*t|cd+U#jJvsu)vsSn~Mkfrmu9p}u7vwv]So!McW#Xa!ax5@A5aY:5;5<H|>kJv~vYrquJu3x4ib#T)2@SmZM?C2F|Bj:rmu9@xPhI(a*a#U#`a3-5Abb|L~@:RhK9:4E|0@52B5G|#C::aY?C2F|-:2<BaY?C2F|.5Jvk!a)javYrquJu3x4ia#T)2@SmYM?C2F|HAxPhH(!a#U#`a*-5Abb|4~@:RhJ9:4E|R@52B5G|F:2<BaY?C2F|Sc^#Xa2j=Qq5CJvB!-g<v{z;hhM?C2F|Zi[vrv{z;hiM?C2F|XKsA>!a)-g<v{z;h[eb?C2F|]i[vrv{z;h]eb?C2F|^iZu.vix,hZq3ah!.(?C2F|QOu!5ShXM:2<BaY?C2F|P",13494,2713,49,25,61),T;(function(e){e[e.VALUE_LENGTH=49152]=`VALUE_LENGTH`,e[e.FLAG13=8192]=`FLAG13`,e[e.BRANCH_LENGTH=8064]=`BRANCH_LENGTH`,e[e.JUMP_TABLE=127]=`JUMP_TABLE`,e[e.VALUE_MASK=8191]=`VALUE_MASK`})(T||(T={}));function E(e){"@babel/helpers - typeof";return E=typeof Symbol==`function`&&typeof Symbol.iterator==`symbol`?function(e){return typeof e}:function(e){return e&&typeof Symbol==`function`&&e.constructor===Symbol&&e!==Symbol.prototype?`symbol`:typeof e},E(e)}function de(e,t){if(E(e)!=`object`||!e)return e;var n=e[Symbol.toPrimitive];if(n!==void 0){var r=n.call(e,t||`default`);if(E(r)!=`object`)return r;throw TypeError(`@@toPrimitive must return a primitive value.`)}return(t===`string`?String:Number)(e)}function fe(e){var t=de(e,`string`);return E(t)==`symbol`?t:t+``}function D(e,t,n){return(t=fe(t))in e?Object.defineProperty(e,t,{value:n,enumerable:!0,configurable:!0,writable:!0}):e[t]=n,e}var O;(function(e){e[e.AMP=38]=`AMP`,e[e.NUM=35]=`NUM`,e[e.SEMI=59]=`SEMI`,e[e.EQUALS=61]=`EQUALS`,e[e.ZERO=48]=`ZERO`,e[e.NINE=57]=`NINE`,e[e.LOWER_A=97]=`LOWER_A`,e[e.LOWER_X=120]=`LOWER_X`})(O||(O={}));var k=32,pe=21,me=2097151,he=2047,ge=0;function _e(e){let t=e>>>pe;return t===he?ge:t}function ve(e){return e-O.ZERO>>>0<=9}function ye(e){return(e|k)-O.LOWER_A>>>0<=5}function be(e){return(e|k)-O.LOWER_A>>>0<=25}function xe(e){return e===O.EQUALS||be(e)||ve(e)}var Se;(function(e){e[e.EntityStart=0]=`EntityStart`,e[e.NumericStart=1]=`NumericStart`,e[e.NumericDecimal=2]=`NumericDecimal`,e[e.NumericHex=3]=`NumericHex`,e[e.NamedEntity=4]=`NamedEntity`})(Se||(Se={}));var Ce;(function(e){e[e.Legacy=0]=`Legacy`,e[e.Strict=1]=`Strict`,e[e.Attribute=2]=`Attribute`})(Ce||(Ce={}));function we(e,t,n,r){let i=(t&T.BRANCH_LENGTH)>>7,a=t&T.JUMP_TABLE;if(a){if(i===0)return r===a?n:-1;let t=r-a;if(t>>>0>=i)return-1;let o=e[n+t];return o===0?-1:n+i+o-1&65535}if(i===0)return-1;let o=i+1>>1,s=n+o+i;for(let t=0;t<i;t++){let i=e[n+(t>>1)]>>((t&1)<<3)&255;if(i===r)return s+e[n+o+t]&65535;if(i>r)return-1}return-1}function Te(e,t,n){return n===1?String.fromCharCode(e[t]&T.VALUE_MASK):n===2?String.fromCharCode(e[t+1]):String.fromCharCode(e[t+1],e[t+2])}function Ee(e,t,n){let r=t+1,i=0,a=r;if(r<n&&(e.charCodeAt(r)|k)===O.LOWER_X)for(r+=1,a=r;r<n;){let t=e.charCodeAt(r);if(ve(t))i=i*16+(t-O.ZERO);else if(ye(t))i=i*16+((t|k)-O.LOWER_A+10);else break;r+=1}else for(;r<n;){let t=e.charCodeAt(r)-O.ZERO;if(t>>>0>9)break;i=i*10+t,r+=1}if(r===a)return 0;r<n&&e.charCodeAt(r)===O.SEMI&&(r+=1),i>1114111&&(i=1114112);let o=r-t;return o>=he&&(ge=o,o=he),o<<pe|i}function De(e,t,n){let r=ue,i=e.indexOf(`&`);if(i<0)return e;let a=e.length,o=0,s=``,c=r[0],l=c&T.JUMP_TABLE,u=(c&T.BRANCH_LENGTH)>>7;do{let c=i+1,d=e.charCodeAt(c),f,p;if(d===O.NUM){let n=Ee(e,c,a);f=_e(n),t&&f>0&&e.charCodeAt(c+f-1)!==O.SEMI&&(f=0),p=f===0?``:ce(n&me)}else if(be(d)){f=0,p=``;let n=d-l,i;if(n>>>0<u){let e=r[1+n];i=e===0?-1:u+e&65535}else i=-1;let o=0,s=0,m=i<0?0:r[i],h=c+1;trie:for(;h<a;){for(;(m&(T.VALUE_LENGTH|T.FLAG13))===0&&(m&T.JUMP_TABLE)!==0;){let t=m&T.JUMP_TABLE,n=(m&T.BRANCH_LENGTH)>>7;if(n===0){if(e.charCodeAt(h)!==t)break trie;i+=1}else{let a=e.charCodeAt(h)-t;if(a>>>0>=n)break trie;let o=r[i+1+a];if(o===0)break trie;i=i+n+o&65535}if(m=r[i],h+=1,h>=a)break trie}if((m&(T.VALUE_LENGTH|T.FLAG13))===T.FLAG13){let t=(m&T.BRANCH_LENGTH)>>7;if(e.charCodeAt(h)!==(m&T.JUMP_TABLE))break;h+=1;let n=t-1,a=i+1,o=0;for(;o+1<n;o+=2){let t=r[a];if(e.charCodeAt(h)!==(t&255)||(h+=1,e.charCodeAt(h)!==(t>>8&255)))break trie;h+=1,a+=1}if(o<n){if(e.charCodeAt(h)!==(r[a]&255))break;h+=1}i+=1+(t>>1),m=r[i];continue}let n=m>>>14,l=e.charCodeAt(h);if(n!==0){if(l===O.SEMI){f=h-c+1,p=n===1?String.fromCharCode(m&T.VALUE_MASK):Te(r,i,n);break}if(!t&&(m&T.FLAG13)===0&&(f=h-c,o=i,s=n),n===1)break}let u=we(r,m,i+(n||1),l);if(u<0)break;i=u,m=r[i],h+=1}if(p===``){let e=m>>>14;e!==0&&!t&&(m&T.FLAG13)===0&&(f=h-c,o=i,s=e),f>0&&(p=Te(r,o,s))}}else f=0,p=``;f===0||n&&d!==O.NUM&&e.charCodeAt(c+f-1)!==O.SEMI&&c+f<a&&xe(e.charCodeAt(c+f))?i=c:(o<i&&(s+=e.slice(o,i)),s+=p,i=o=c+f),e.charCodeAt(i)!==O.AMP&&(i=e.indexOf(`&`,i))}while(i>=0);return s+e.slice(o)}function Oe(e){return De(e,!0,!1)}var ke=t({arrayReplaceAt:()=>je,asciiTrim:()=>R,callable:()=>Ae,escapeHtml:()=>M,escapeRE:()=>Ue,fromCodePoint:()=>A,isMdAsciiPunct:()=>I,isPunctChar:()=>We,isPunctCharCode:()=>F,isSpace:()=>N,isValidEntityCode:()=>Me,isWhiteSpace:()=>P,lib:()=>Ke,normalizeReference:()=>L,unescapeAll:()=>j,unescapeMd:()=>Le});function Ae(e){let t=function(...n){return Reflect.construct(e,n,new.target&&new.target!==t?new.target:e)};return Object.defineProperty(t,"name",{value:e.name}),Object.setPrototypeOf(t,e),t.prototype=e.prototype,t}function je(e,t,n){return[].concat(e.slice(0,t),n,e.slice(t+1))}function Me(e){return!(e>=55296&&e<=57343||e>=64976&&e<=65007||(e&65535)==65535||(e&65535)==65534||e>=0&&e<=8||e===11||e>=14&&e<=31||e>=127&&e<=159||e>1114111)}function A(e){if(e>65535){e-=65536;let t=55296+(e>>10),n=56320+(e&1023);return String.fromCharCode(t,n)}return String.fromCharCode(e)}var Ne=/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g,Pe=RegExp(`${Ne.source}|&([a-z#][a-z0-9]{1,31});`,`gi`),Fe=/^#((?:x[a-f0-9]{1,8}|[0-9]{1,8}))$/i;function Ie(e,t){if(t.charCodeAt(0)===35&&Fe.test(t)){let n=t[1].toLowerCase()===`x`?parseInt(t.slice(2),16):parseInt(t.slice(1),10);return Me(n)?A(n):e}let n=Oe(e);return n===e?e:n}function Le(e){return e.indexOf(`\\`)<0?e:e.replace(Ne,`$1`)}function j(e){return e.indexOf(`\\`)<0&&e.indexOf(`&`)<0?e:e.replace(Pe,function(e,t,n){return t||Ie(e,n)})}var Re=/[&<>"]/,ze=/[&<>"]/g,Be={"&":`&amp;`,"<":`&lt;`,">":`&gt;`,'"':`&quot;`};function Ve(e){return Be[e]}function M(e){return Re.test(e)?e.replace(ze,Ve):e}var He=/[.?*+^$[\]\\(){}|-]/g;function Ue(e){return e.replace(He,`\\$&`)}function N(e){switch(e){case 9:case 32:return!0}return!1}function P(e){if(e>=8192&&e<=8202)return!0;switch(e){case 9:case 10:case 11:case 12:case 13:case 32:case 160:case 5760:case 8239:case 8287:case 12288:return!0}return!1}function We(e){return ne.test(e)||re.test(e)}function F(e){return We(A(e))}function I(e){switch(e){case 33:case 34:case 35:case 36:case 37:case 38:case 39:case 40:case 41:case 42:case 43:case 44:case 45:case 46:case 47:case 58:case 59:case 60:case 61:case 62:case 63:case 64:case 91:case 92:case 93:case 94:case 95:case 96:case 123:case 124:case 125:case 126:return!0;default:return!1}}function L(e){return e=e.trim().replace(/\s+/g,` `),e.toLowerCase().toUpperCase()}function Ge(e){return e===32||e===9||e===10||e===13}function R(e){let t=0;for(;t<e.length&&Ge(e.charCodeAt(t));t++);let n=e.length-1;for(;n>=t&&Ge(e.charCodeAt(n));n--);return e.slice(t,n+1)}var Ke={mdurl:x,ucmicro:S};function qe(e,t,n){let r,i,a,o,s=e.posMax,c=e.pos;for(e.pos=t+1,r=1;e.pos<s;){if(a=e.src.charCodeAt(e.pos),a===93&&(r--,r===0)){i=!0;break}if(o=e.pos,e.md.inline.skipToken(e),a===91){if(o===e.pos-1)r++;else if(n)return e.pos=c,-1}}let l=-1;return i&&(l=e.pos),e.pos=c,l}function Je(e,t,n){let r,i=t,a={ok:!1,pos:0,str:``};if(e.charCodeAt(i)===60){for(i++;i<n;){if(r=e.charCodeAt(i),r===10||r===60)return a;if(r===62)return a.pos=i+1,a.str=j(e.slice(t+1,i)),a.ok=!0,a;r===92&&i+1<n?i+=2:i++}return a}let o=0;for(;i<n&&(r=e.charCodeAt(i),!(r===32||r<32||r===127));)if(r===92&&i+1<n){if(e.charCodeAt(i+1)===32){i++;continue}i+=2}else{if(r===40&&(o++,o>32))return a;if(r===41){if(o===0)break;o--}i++}return t===i||o!==0||(a.str=j(e.slice(t,i)),a.pos=i,a.ok=!0),a}function Ye(e,t,n,r){let i,a=t,o={ok:!1,can_continue:!1,pos:0,str:``,marker:0};if(r)o.str=r.str,o.marker=r.marker;else{if(a>=n)return o;let r=e.charCodeAt(a);if(r!==34&&r!==39&&r!==40)return o;t++,a++,r===40&&(r=41),o.marker=r}for(;a<n;){if(i=e.charCodeAt(a),i===o.marker)return o.pos=a+1,o.str+=j(e.slice(t,a)),o.ok=!0,o;if(i===40&&o.marker===41)return o;i===92&&a+1<n&&a++,a++}return o.can_continue=!0,o.str+=j(e.slice(t,a)),o}var Xe=t({parseLinkDestination:()=>Je,parseLinkLabel:()=>qe,parseLinkTitle:()=>Ye}),z=class{constructor(e,t,n){D(this,`map`,null),D(this,`level`,0),D(this,`children`,null),D(this,`content`,``),D(this,`markup`,``),D(this,`info`,``),D(this,`block`,!1),D(this,`hidden`,!1),this.type=e,this.tag=t,this.attrs=null,this.nesting=n,this.meta=null}attrIndex(e){if(!this.attrs)return-1;let t=this.attrs;for(let n=0,r=t.length;n<r;n++)if(t[n][0]===e)return n;return-1}attrPush(e){this.attrs?this.attrs.push(e):this.attrs=[e]}attrSet(e,t){let n=this.attrIndex(e),r=[e,t];n<0?this.attrPush(r):this.attrs[n]=r}attrGet(e){let t=this.attrIndex(e),n=null;return t>=0&&(n=this.attrs[t][1]),n}attrJoin(e,t){let n=this.attrIndex(e);n<0?this.attrPush([e,t]):this.attrs[n][1]=`${this.attrs[n][1]} ${t}`}},B=class{constructor(){D(this,`__rules__`,[]),D(this,`__cache__`,null)}__find__(e){for(let t=0;t<this.__rules__.length;t++)if(this.__rules__[t].name===e)return t;return-1}__compile__(){let e=new Set;this.__rules__.forEach(t=>{t.enabled&&t.alt.forEach(t=>{t&&e.add(t)})}),this.__cache__=Object.create(null),this.__cache__[``]=[],this.__rules__.forEach(e=>{e.enabled&&this.__cache__[``].push(e.fn)}),e.forEach(e=>{this.__cache__[e]=[],this.__rules__.forEach(t=>{t.enabled&&t.alt.indexOf(e)>=0&&this.__cache__[e].push(t.fn)})})}at(e,t,n={}){let r=this.__find__(e);if(r===-1)throw Error(`Parser rule not found: ${e}`);this.__rules__[r].fn=t,this.__rules__[r].alt=n.alt||[],this.__cache__=null}before(e,t,n,r={}){let i=this.__find__(e);if(i===-1)throw Error(`Parser rule not found: ${e}`);this.__rules__.splice(i,0,{name:t,enabled:!0,fn:n,alt:r.alt||[]}),this.__cache__=null}after(e,t,n,r={}){let i=this.__find__(e);if(i===-1)throw Error(`Parser rule not found: ${e}`);this.__rules__.splice(i+1,0,{name:t,enabled:!0,fn:n,alt:r.alt||[]}),this.__cache__=null}push(e,t,n={}){this.__rules__.push({name:e,enabled:!0,fn:t,alt:n.alt||[]}),this.__cache__=null}enable(e,t=!1){Array.isArray(e)||(e=[e]);let n=[];return e.forEach(e=>{let r=this.__find__(e);if(r<0){if(t)return;throw Error(`Rules manager: invalid rule name ${e}`)}this.__rules__[r].enabled=!0,n.push(e)}),this.__cache__=null,n}enableOnly(e,t=!1){Array.isArray(e)||(e=[e]),this.__rules__.forEach(e=>{e.enabled=!1}),this.enable(e,t)}disable(e,t=!1){Array.isArray(e)||(e=[e]);let n=[];return e.forEach(e=>{let r=this.__find__(e);if(r<0){if(t)return;throw Error(`Rules manager: invalid rule name ${e}`)}this.__rules__[r].enabled=!1,n.push(e)}),this.__cache__=null,n}getRules(e){return this.__cache__||this.__compile__(),this.__cache__[e]||[]}},V={};V.code_inline=function(e,t,n,r,i){let a=e[t];return`<code${i.renderAttrs(a)}>${M(a.content)}</code>`},V.code_block=function(e,t,n,r,i){let a=e[t];return`<pre${i.renderAttrs(a)}><code>${M(e[t].content)}</code></pre>\n`},V.fence=function(e,t,n,r,i){let a=e[t],o=a.info?j(a.info).trim():``,s=``,c=``;if(o){let e=o.split(/(\s+)/g);s=e[0],c=e.slice(2).join(``)}let l;if(l=n.highlight&&n.highlight(a.content,s,c)||M(a.content),l.indexOf(`<pre`)===0)return l+`
`;if(o){let e=a.attrIndex(`class`),t=a.attrs?a.attrs.slice():[];e<0?t.push([`class`,`${n.langPrefix}${s}`]):(t[e]=[t[e][0],t[e][1]],t[e][1]+=` ${n.langPrefix}${s}`);let r={attrs:t};return`<pre><code${i.renderAttrs(r)}>${l}</code></pre>\n`}return`<pre><code${i.renderAttrs(a)}>${l}</code></pre>\n`},V.image=function(e,t,n,r,i){let a=e[t];return a.attrs[a.attrIndex(`alt`)][1]=i.renderInlineAsText(a.children,n,r),i.renderToken(e,t,n)},V.hardbreak=function(e,t,n){return n.xhtmlOut?`<br />
`:`<br>
`},V.softbreak=function(e,t,n){return n.breaks?n.xhtmlOut?`<br />
`:`<br>
`:`
`},V.text=function(e,t){return M(e[t].content)},V.html_block=function(e,t){return e[t].content},V.html_inline=function(e,t){return e[t].content};var Ze=class{constructor(){D(this,`rules`,Object.assign({},V))}renderAttrs(e){let t,n,r;if(!e.attrs)return``;for(r=``,t=0,n=e.attrs.length;t<n;t++)r+=` ${M(e.attrs[t][0])}="${M(String(e.attrs[t][1]))}"`;return r}renderToken(e,t,n){let r=e[t],i=``;if(r.hidden)return``;let a=t-1;for(;a>=0&&e[a].hidden&&e[a].nesting===0;)a--;r.block&&r.nesting!==-1&&a>=0&&e[a].hidden&&e[a].nesting===-1&&(i+=`
`),i+=(r.nesting===-1?`</`:`<`)+r.tag,i+=this.renderAttrs(r),r.nesting===0&&n.xhtmlOut&&(i+=` /`);let o=!1;if(r.block&&(o=!0,r.nesting===1)){let n=t+1;for(;n<e.length&&e[n].hidden&&e[n].nesting===0;)n++;if(n<e.length){let t=e[n];(t.type===`inline`||t.hidden||t.nesting===-1&&t.tag===r.tag)&&(o=!1)}}return i+=o?`>
`:`>`,i}renderInline(e,t,n){let r=``,i=this.rules;for(let a=0,o=e.length;a<o;a++){let o=e[a].type;i[o]===void 0?r+=this.renderToken(e,a,t):r+=i[o](e,a,t,n,this)}return r}renderInlineAsText(e,t,n){let r=``;for(let i=0,a=e.length;i<a;i++)switch(e[i].type){case`text`:case`code_inline`:r+=e[i].content;break;case`image`:r+=this.renderInlineAsText(e[i].children,t,n);break;case`html_inline`:case`html_block`:r+=e[i].content;break;case`softbreak`:case`hardbreak`:r+=`
`}return r}render(e,t,n){let r=``,i=this.rules;for(let a=0,o=e.length;a<o;a++){let o=e[a].type;o===`inline`?r+=this.renderInline(e[a].children,t,n):i[o]===void 0?r+=this.renderToken(e,a,t):r+=i[o](e,a,t,n,this)}return r}},Qe=class{constructor(e,t,n){D(this,`tokens`,[]),D(this,`inlineMode`,!1),D(this,`Token`,z),this.src=e,this.env=n,this.md=t}},$e=/\r\n?/g,et=/\0/g;function tt(e){let t;t=e.src.replace($e,`
`),t=t.replace(et,`�`),e.src=t}function nt(e){let t;e.inlineMode?(t=new e.Token(`inline`,``,0),t.content=e.src,t.map=[0,1],t.children=[],e.tokens.push(t)):e.md.block.parse(e.src,e.md,e.env,e.tokens)}function rt(e){let t=e.tokens,n=0;for(let e=0;e<t.length;e++)t[e].type!==`reference_definition`&&(e!==n&&(t[n]=t[e]),n++);t.length!==n&&(t.length=n)}function it(e){let t=e.tokens;for(let n=0,r=t.length;n<r;n++){let r=t[n];r.type===`inline`&&e.md.inline.parse(r.content,e.md,e.env,r.children)}}function at(e){return/^<a[>\s]/i.test(e)}function ot(e){return/^<\/a\s*>/i.test(e)}function st(e){let t=e.tokens;if(e.md.options.linkify)for(let n=0,r=t.length;n<r;n++){if(t[n].type!==`inline`||!e.md.linkify.test(t[n].content))continue;let r=t[n].children,i=[],a=0;for(let t=r.length-1;t>=0;t--){let n=r[t];if(n.type===`link_close`)for(t--;r[t].level!==n.level&&r[t].type!==`link_open`;)t--;else if(n.type===`html_inline`&&(at(n.content)&&a>0&&a--,ot(n.content)&&a++),!(a>0)&&n.type===`text`&&e.md.linkify.test(n.content)){let a=n.content,o=e.md.linkify.match(a),s=[],c=n.level,l=0;o.length>0&&o[0].index===0&&t>0&&r[t-1].type===`text_special`&&(o=o.slice(1));for(let t=0;t<o.length;t++){let n=o[t].url,r=e.md.normalizeLink(n);if(!e.md.validateLink(r))continue;let i=o[t].text;i=o[t].schema?o[t].schema===`mailto:`&&!/^mailto:/i.test(i)?e.md.normalizeLinkText(`mailto:${i}`).replace(/^mailto:/,``):e.md.normalizeLinkText(i):e.md.normalizeLinkText(`http://${i}`).replace(/^http:\/\//,``);let u=o[t].index;if(u>l){let t=new e.Token(`text`,``,0);t.content=a.slice(l,u),t.level=c,s.push(t)}let d=new e.Token(`link_open`,`a`,1);d.attrs=[[`href`,r]],d.level=c++,d.markup=`linkify`,d.info=`auto`,s.push(d);let f=new e.Token(`text`,``,0);f.content=i,f.level=c,s.push(f);let p=new e.Token(`link_close`,`a`,-1);p.level=--c,p.markup=`linkify`,p.info=`auto`,s.push(p),l=o[t].lastIndex}if(l<a.length){let t=new e.Token(`text`,``,0);t.content=a.slice(l),t.level=c,s.push(t)}i.push({index:t,nodes:s})}}if(i.length>0){let e=r.length;for(let t of i)e+=t.nodes.length-1;let a=Array(e),o=0,s=0;i.reverse();for(let e=0;e<r.length;e++){let t=i[o];if((t==null?void 0:t.index)===e){for(let e of t.nodes)a[s++]=e;o++}else a[s++]=r[e]}t[n].children=a}}}var ct=/\+-|\.\.|\?\?\?\?|!!!!|,,|--/,lt=/\((c|tm|r)\)/i,ut=/\((c|tm|r)\)/gi,dt={c:`©`,r:`®`,tm:`™`};function ft(e,t){return dt[t.toLowerCase()]}function pt(e){let t=0;for(let n=e.length-1;n>=0;n--){let r=e[n];r.type===`text`&&!t&&(r.content=r.content.replace(ut,ft)),r.type===`link_open`&&r.info===`auto`&&t--,r.type===`link_close`&&r.info===`auto`&&t++}}function mt(e){let t=0;for(let n=e.length-1;n>=0;n--){let r=e[n];r.type===`text`&&!t&&ct.test(r.content)&&(r.content=r.content.replace(/\+-/g,`±`).replace(/\.{2,}/g,`…`).replace(/([?!])…/g,`$1..`).replace(/([?!]){4,}/g,`$1$1$1`).replace(/,{2,}/g,`,`).replace(/(^|[^-])---(?=[^-]|$)/gm,`$1—`).replace(/(^|\s)--(?=\s|$)/gm,`$1–`).replace(/(^|[^-\s])--(?=[^-\s]|$)/gm,`$1–`)),r.type===`link_open`&&r.info===`auto`&&t--,r.type===`link_close`&&r.info===`auto`&&t++}}function ht(e){let t;if(e.md.options.typographer)for(t=e.tokens.length-1;t>=0;t--)e.tokens[t].type===`inline`&&(lt.test(e.tokens[t].content)&&pt(e.tokens[t].children),ct.test(e.tokens[t].content)&&mt(e.tokens[t].children))}var gt=/['"]/,_t=/['"]/g,vt=`’`,yt=1e3;function bt(e,t,n){for(;e.length>n;){let n=e.pop();n.isSingleQuote?t.single=n.prevSameQuoteIdx:t.double=n.prevSameQuoteIdx}}function H(e,t,n,r){e[t]||(e[t]=[]),e[t].push({pos:n,ch:r})}function xt(e,t){let n=``,r=0;t.sort((e,t)=>e.pos-t.pos);for(let i=0;i<t.length;i++){let a=t[i];n+=e.slice(r,a.pos)+a.ch,r=a.pos+1}return n+e.slice(r)}function St(e,t){let n,r=[],i={single:-1,double:-1},a={};for(let o=0;o<e.length;o++){let s=e[o],c=e[o].level;for(n=r.length-1;n>=0&&!(r[n].level<=c);n--);if(bt(r,i,n+1),s.type!==`text`)continue;let l=s.content,u=0,d=l.length;OUTER:for(;u<d;){_t.lastIndex=u;let s=_t.exec(l);if(!s)break;let f=!0,p=!0;u=s.index+1;let m=s[0]===`'`,h=32;if(s.index-1>=0)h=l.charCodeAt(s.index-1);else for(n=o-1;n>=0&&e[n].type!==`softbreak`&&e[n].type!==`hardbreak`;n--)if(e[n].content){h=e[n].content.charCodeAt(e[n].content.length-1);break}let g=32;if(u<d)g=l.charCodeAt(u);else for(n=o+1;n<e.length&&e[n].type!==`softbreak`&&e[n].type!==`hardbreak`;n++)if(e[n].content){g=e[n].content.charCodeAt(0);break}let _=I(h)||F(h),v=I(g)||F(g),y=P(h),b=P(g);if(b?f=!1:v&&(y||_||(f=!1)),y?p=!1:_&&(b||v||(p=!1)),g===34&&s[0]===`"`&&h>=48&&h<=57&&(p=f=!1),f&&p&&(f=_,p=v),!f&&!p)m&&H(a,o,s.index,vt);else{if(p&&(n=m?i.single:i.double,n>=0&&r[n].level===c)){let e=r[n],c,l;m?(c=t.md.options.quotes[2],l=t.md.options.quotes[3]):(c=t.md.options.quotes[0],l=t.md.options.quotes[1]),H(a,o,s.index,l),H(a,e.tokenIdx,e.contentPos,c),bt(r,i,n);continue OUTER}if(f){if(r.length>=yt)return;r.push({tokenIdx:o,contentPos:s.index,isSingleQuote:m,level:c,prevSameQuoteIdx:m?i.single:i.double}),m?i.single=r.length-1:i.double=r.length-1}else p&&m&&H(a,o,s.index,vt)}}}Object.keys(a).forEach(function(t){let n=Number(t);e[n].content=xt(e[n].content,a[t])})}function Ct(e){if(e.md.options.typographer)for(let t=e.tokens.length-1;t>=0;t--)e.tokens[t].type===`inline`&&gt.test(e.tokens[t].content)&&St(e.tokens[t].children,e)}function wt(e){let t,n,r=e.length;for(t=0;t<r;t++)e[t].type===`text_special`&&(e[t].type=`text`);for(t=n=0;t<r;t++)e[t].type===`text`&&t+1<r&&e[t+1].type===`text`?e[t+1].content=e[t].content+e[t+1].content:(t!==n&&(e[n]=e[t]),n++);t!==n&&(e.length=n)}function Tt(e){let t,n,r=e.tokens,i=r.length;for(let e=0;e<i;e++){if(r[e].type!==`inline`)continue;let i=r[e].children,a=i.length;for(t=0;t<a;t++)i[t].type===`text_special`&&(i[t].type=`text`),i[t].children&&wt(i[t].children);for(t=n=0;t<a;t++)i[t].type===`text`&&t+1<a&&i[t+1].type===`text`?i[t+1].content=i[t].content+i[t+1].content:(t!==n&&(i[n]=i[t]),n++);t!==n&&(i.length=n)}}var Et=[[`normalize`,tt],[`block`,nt],[`strip_references`,rt],[`inline`,it],[`linkify`,st],[`replacements`,ht],[`smartquotes`,Ct],[`text_join`,Tt]],Dt=class{constructor(){D(this,`ruler`,new B),D(this,`State`,Qe);for(let e=0;e<Et.length;e++)this.ruler.push(Et[e][0],Et[e][1])}process(e){let t=this.ruler.getRules(``);for(let n=0,r=t.length;n<r;n++)t[n](e)}},Ot=class{constructor(e,t,n,r){D(this,`bMarks`,[]),D(this,`eMarks`,[]),D(this,`tShift`,[]),D(this,`sCount`,[]),D(this,`bsCount`,[]),D(this,`blkIndent`,0),D(this,`line`,0),D(this,`lineMax`,0),D(this,`tight`,!1),D(this,`listIndent`,-1),D(this,`parentType`,`root`),D(this,`level`,0),D(this,`Token`,z),this.src=e,this.md=t,this.env=n,this.tokens=r;let i=this.src;for(let e=0,t=0,n=0,r=0,a=i.length,o=!1;t<a;t++){let s=i.charCodeAt(t);if(!o){if(N(s)){n++,s===9?r+=4-r%4:r++;continue}o=!0}(s===10||t===a-1)&&(s!==10&&t++,this.bMarks.push(e),this.eMarks.push(t),this.tShift.push(n),this.sCount.push(r),this.bsCount.push(0),o=!1,n=0,r=0,e=t+1)}this.bMarks.push(i.length),this.eMarks.push(i.length),this.tShift.push(0),this.sCount.push(0),this.bsCount.push(0),this.lineMax=this.bMarks.length-1}push(e,t,n){let r=new z(e,t,n);return r.block=!0,n<0&&this.level--,r.level=this.level,n>0&&this.level++,this.tokens.push(r),r}isEmpty(e){return this.bMarks[e]+this.tShift[e]>=this.eMarks[e]}skipEmptyLines(e){for(let t=this.lineMax;e<t&&!(this.bMarks[e]+this.tShift[e]<this.eMarks[e]);e++);return e}skipSpaces(e){for(let t=this.src.length;e<t&&N(this.src.charCodeAt(e));e++);return e}skipSpacesBack(e,t){if(e<=t)return e;for(;e>t;)if(!N(this.src.charCodeAt(--e)))return e+1;return e}skipChars(e,t){for(let n=this.src.length;e<n&&this.src.charCodeAt(e)===t;e++);return e}skipCharsBack(e,t,n){if(e<=n)return e;for(;e>n;)if(t!==this.src.charCodeAt(--e))return e+1;return e}getLines(e,t,n,r){if(e>=t)return``;let i=Array(t-e);for(let a=0,o=e;o<t;o++,a++){let e=0,s=this.bMarks[o],c=s,l;for(l=o+1<t||r?this.eMarks[o]+1:this.eMarks[o];c<l&&e<n;){let t=this.src.charCodeAt(c);if(N(t))t===9?e+=4-(e+this.bsCount[o])%4:e++;else if(c-s<this.tShift[o])e++;else break;c++}e>n?i[a]=Array(e-n+1).join(` `)+this.src.slice(c,l):i[a]=this.src.slice(c,l)}return i.join(``)}},kt=65536;function At(e,t){let n=e.bMarks[t]+e.tShift[t],r=e.eMarks[t];return e.src.slice(n,r)}function jt(e){let t=[],n=e.length,r=0,i=e.charCodeAt(r),a=!1,o=0,s=``;for(;r<n;)i===124&&(a?(s+=e.substring(o,r-1),o=r):(t.push(s+e.substring(o,r)),s=``,o=r+1)),a=i===92,r++,i=e.charCodeAt(r);return t.push(s+e.substring(o)),t}function Mt(e,t,n,r){if(t+2>n)return!1;let i=t+1;if(e.sCount[i]<e.blkIndent||e.sCount[i]-e.blkIndent>=4)return!1;let a=e.bMarks[i]+e.tShift[i];if(a>=e.eMarks[i])return!1;let o=e.src.charCodeAt(a++);if(o!==124&&o!==45&&o!==58||a>=e.eMarks[i])return!1;let s=e.src.charCodeAt(a++);if(s!==124&&s!==45&&s!==58&&!N(s)||o===45&&N(s))return!1;for(;a<e.eMarks[i];){let t=e.src.charCodeAt(a);if(t!==124&&t!==45&&t!==58&&!N(t))return!1;a++}let c=At(e,t+1),l=c.split(`|`),u=[];for(let e=0;e<l.length;e++){let t=l[e].trim();if(!t){if(e===0||e===l.length-1)continue;return!1}if(!/^:?-+:?$/.test(t))return!1;t.charCodeAt(t.length-1)===58?u.push(t.charCodeAt(0)===58?`center`:`right`):t.charCodeAt(0)===58?u.push(`left`):u.push(``)}if(c=At(e,t).trim(),c.indexOf(`|`)===-1||e.sCount[t]-e.blkIndent>=4)return!1;l=jt(c),l.length&&l[0]===``&&l.shift(),l.length&&l[l.length-1]===``&&l.pop();let d=l.length;if(d===0||d!==u.length)return!1;if(r)return!0;let f=e.parentType;e.parentType=`table`;let p=e.md.block.ruler.getRules(`blockquote`),m=e.push(`table_open`,`table`,1),h=[t,0];m.map=h;let g=e.push(`thead_open`,`thead`,1);g.map=[t,t+1];let _=e.push(`tr_open`,`tr`,1);_.map=[t,t+1];for(let t=0;t<l.length;t++){let n=e.push(`th_open`,`th`,1);u[t]&&(n.attrs=[[`style`,`text-align:${u[t]}`]]);let r=e.push(`inline`,``,0);r.content=l[t].trim(),r.children=[],e.push(`th_close`,`th`,-1)}e.push(`tr_close`,`tr`,-1),e.push(`thead_close`,`thead`,-1);let v,y=0;for(i=t+2;i<n&&!(e.sCount[i]<e.blkIndent);i++){let r=!1;for(let t=0,a=p.length;t<a;t++)if(p[t](e,i,n,!0)){r=!0;break}if(r||(c=At(e,i).trim(),!c)||e.sCount[i]-e.blkIndent>=4||(l=jt(c),l.length&&l[0]===``&&l.shift(),l.length&&l[l.length-1]===``&&l.pop(),y+=d-l.length,y>kt))break;if(i===t+2){let n=e.push(`tbody_open`,`tbody`,1);n.map=v=[t+2,0]}let a=e.push(`tr_open`,`tr`,1);a.map=[i,i+1];for(let t=0;t<d;t++){let n=e.push(`td_open`,`td`,1);u[t]&&(n.attrs=[[`style`,`text-align:${u[t]}`]]);let r=e.push(`inline`,``,0);r.content=l[t]?l[t].trim():``,r.children=[],e.push(`td_close`,`td`,-1)}e.push(`tr_close`,`tr`,-1)}return v&&(e.push(`tbody_close`,`tbody`,-1),v[1]=i),e.push(`table_close`,`table`,-1),h[1]=i,e.parentType=f,e.line=i,!0}function Nt(e,t,n){if(e.sCount[t]-e.blkIndent<4)return!1;let r=t+1,i=r;for(;r<n;)if(e.isEmpty(r))r++;else if(e.sCount[r]-e.blkIndent>=4)r++,i=r;else break;e.line=i;let a=e.push(`code_block`,`code`,0);return a.content=e.getLines(t,i,4+e.blkIndent,!1)+`
`,a.map=[t,e.line],!0}function Pt(e,t,n,r){let i=e.bMarks[t]+e.tShift[t],a=e.eMarks[t];if(e.sCount[t]-e.blkIndent>=4||i+3>a)return!1;let o=e.src.charCodeAt(i);if(o!==126&&o!==96)return!1;let s=i;i=e.skipChars(i,o);let c=i-s;if(c<3)return!1;let l=e.src.slice(s,i),u=e.src.slice(i,a);if(o===96&&u.indexOf(String.fromCharCode(o))>=0)return!1;if(r)return!0;let d=t,f=!1;for(;d++,!(d>=n||(i=s=e.bMarks[d]+e.tShift[d],a=e.eMarks[d],i<a&&e.sCount[d]<e.blkIndent));)if(e.src.charCodeAt(i)===o&&!(e.sCount[d]-e.blkIndent>=4)&&(i=e.skipChars(i,o),!(i-s<c)&&(i=e.skipSpaces(i),!(i<a)))){f=!0;break}c=e.sCount[t],e.line=d+ +!!f;let p=e.push(`fence`,`code`,0);return p.info=u,p.content=e.getLines(t+1,d,c,!0),p.markup=l,p.map=[t,e.line],!0}function Ft(e,t,n,r){let i=e.bMarks[t]+e.tShift[t],a=e.eMarks[t],o=e.lineMax;if(e.sCount[t]-e.blkIndent>=4||e.src.charCodeAt(i)!==62)return!1;if(r)return!0;let s=[],c=[],l=[],u=[],d=e.md.block.ruler.getRules(`blockquote`),f=e.parentType;e.parentType=`blockquote`;let p=!1,m;for(m=t;m<n;m++){let t=e.sCount[m]<e.blkIndent;if(i=e.bMarks[m]+e.tShift[m],a=e.eMarks[m],i>=a)break;if(e.src.charCodeAt(i++)===62&&!t){let t=e.sCount[m]+1,n,r;e.src.charCodeAt(i)===32?(i++,t++,r=!1,n=!0):e.src.charCodeAt(i)===9?(n=!0,(e.bsCount[m]+t)%4==3?(i++,t++,r=!1):r=!0):n=!1;let o=t;for(s.push(e.bMarks[m]),e.bMarks[m]=i;i<a;){let t=e.src.charCodeAt(i);if(N(t))t===9?o+=4-(o+e.bsCount[m]+ +!!r)%4:o++;else break;i++}p=i>=a,c.push(e.bsCount[m]),e.bsCount[m]=e.sCount[m]+1+ +!!n,l.push(e.sCount[m]),e.sCount[m]=o-t,u.push(e.tShift[m]),e.tShift[m]=i-e.bMarks[m];continue}if(p)break;let r=!1;for(let t=0,i=d.length;t<i;t++)if(d[t](e,m,n,!0)){r=!0;break}if(r){e.lineMax=m,e.blkIndent!==0&&(s.push(e.bMarks[m]),c.push(e.bsCount[m]),u.push(e.tShift[m]),l.push(e.sCount[m]),e.sCount[m]-=e.blkIndent);break}s.push(e.bMarks[m]),c.push(e.bsCount[m]),u.push(e.tShift[m]),l.push(e.sCount[m]),e.sCount[m]=-1}let h=e.blkIndent;e.blkIndent=0;let g=e.push(`blockquote_open`,`blockquote`,1);g.markup=`>`;let _=[t,0];g.map=_,e.md.block.tokenize(e,t,m);let v=e.push(`blockquote_close`,`blockquote`,-1);v.markup=`>`,e.lineMax=o,e.parentType=f,_[1]=e.line;for(let n=0;n<u.length;n++)e.bMarks[n+t]=s[n],e.tShift[n+t]=u[n],e.sCount[n+t]=l[n],e.bsCount[n+t]=c[n];return e.blkIndent=h,!0}function It(e,t,n,r){let i=e.eMarks[t];if(e.sCount[t]-e.blkIndent>=4)return!1;let a=e.bMarks[t]+e.tShift[t],o=e.src.charCodeAt(a++);if(o!==42&&o!==45&&o!==95)return!1;let s=1;for(;a<i;){let t=e.src.charCodeAt(a++);if(t!==o&&!N(t))return!1;t===o&&s++}if(s<3)return!1;if(r)return!0;e.line=t+1;let c=e.push(`hr`,`hr`,0);return c.map=[t,e.line],c.markup=Array(s+1).join(String.fromCharCode(o)),!0}function Lt(e,t){let n=e.eMarks[t],r=e.bMarks[t]+e.tShift[t],i=e.src.charCodeAt(r++);return i!==42&&i!==45&&i!==43||r<n&&!N(e.src.charCodeAt(r))?-1:r}function Rt(e,t){let n=e.bMarks[t]+e.tShift[t],r=e.eMarks[t],i=n;if(i+1>=r)return-1;let a=e.src.charCodeAt(i++);if(a<48||a>57)return-1;for(;;){if(i>=r)return-1;if(a=e.src.charCodeAt(i++),a>=48&&a<=57){if(i-n>=10)return-1}else{if(a===41||a===46)break;return-1}}return i<r&&(a=e.src.charCodeAt(i),!N(a))?-1:i}function zt(e,t){let n=e.level+2;for(let r=t+2,i=e.tokens.length-2;r<i;r++)e.tokens[r].level===n&&e.tokens[r].type===`paragraph_open`&&(e.tokens[r+2].hidden=!0,e.tokens[r].hidden=!0,r+=2)}function Bt(e,t,n,r){let i,a,o,s,c=t,l=!0;if(e.sCount[c]-e.blkIndent>=4||e.listIndent>=0&&e.sCount[c]-e.listIndent>=4&&e.sCount[c]<e.blkIndent)return!1;let u=!1;r&&e.parentType===`paragraph`&&e.sCount[c]>=e.blkIndent&&(u=!0);let d,f,p;if((p=Rt(e,c))>=0){if(d=!0,o=e.bMarks[c]+e.tShift[c],f=Number(e.src.slice(o,p-1)),u&&f!==1)return!1}else if((p=Lt(e,c))>=0)d=!1;else return!1;if(u&&e.skipSpaces(p)>=e.eMarks[c])return!1;if(r)return!0;let m=e.src.charCodeAt(p-1),h=e.tokens.length;d?(s=e.push(`ordered_list_open`,`ol`,1),f!==1&&(s.attrs=[[`start`,f]])):s=e.push(`bullet_list_open`,`ul`,1);let g=[c,0];s.map=g,s.markup=String.fromCharCode(m);let _=!1,v=e.md.block.ruler.getRules(`list`),y=e.parentType;for(e.parentType=`list`;c<n;){a=p,i=e.eMarks[c];let t=e.sCount[c]+p-(e.bMarks[c]+e.tShift[c]),r=t;for(;a<i;){let t=e.src.charCodeAt(a);if(t===9)r+=4-(r+e.bsCount[c])%4;else if(t===32)r++;else break;a++}let u=a,f;f=u>=i?1:r-t,f>4&&(f=1);let h=t+f;s=e.push(`list_item_open`,`li`,1),s.markup=String.fromCharCode(m);let g=[c,0];s.map=g,d&&(s.info=e.src.slice(o,p-1));let y=e.tight,b=e.tShift[c],x=e.sCount[c],S=e.listIndent;if(e.listIndent=e.blkIndent,e.blkIndent=h,e.tight=!0,e.tShift[c]=u-e.bMarks[c],e.sCount[c]=r,u>=i&&e.isEmpty(c+1)?e.line=Math.min(e.line+2,n):e.md.block.tokenize(e,c,n),(!e.tight||_)&&(l=!1),_=e.line-c>1&&e.isEmpty(e.line-1),e.blkIndent=e.listIndent,e.listIndent=S,e.tShift[c]=b,e.sCount[c]=x,e.tight=y,s=e.push(`list_item_close`,`li`,-1),s.markup=String.fromCharCode(m),c=e.line,g[1]=c,c>=n||e.sCount[c]<e.blkIndent||e.sCount[c]-e.blkIndent>=4)break;let C=!1;for(let t=0,r=v.length;t<r;t++)if(v[t](e,c,n,!0)){C=!0;break}if(C)break;if(d){if(p=Rt(e,c),p<0)break;o=e.bMarks[c]+e.tShift[c]}else if(p=Lt(e,c),p<0)break;if(m!==e.src.charCodeAt(p-1))break}return s=d?e.push(`ordered_list_close`,`ol`,-1):e.push(`bullet_list_close`,`ul`,-1),s.markup=String.fromCharCode(m),g[1]=c,e.line=c,e.parentType=y,l&&zt(e,h),!0}var Vt=999;function Ht(e){let t=e.length;for(let n=0;n<e.length-1;n++){let r=e.charCodeAt(n);if(r<55296||r>56319)continue;let i=e.charCodeAt(n+1);i>=56320&&i<=57343&&(t--,n++)}return t}function U(e,t){return Math.min(e.eMarks[t]+1,e.src.length)}function W(e,t){let n=e.lineMax;if(t>=n||e.isEmpty(t))return-1;let r=!1;if(e.sCount[t]-e.blkIndent>3&&(r=!0),e.sCount[t]<0&&(r=!0),!r){let r=e.md.block.ruler.getRules(`reference`),i=e.parentType;e.parentType=`reference`;let a=!1;for(let i=0,o=r.length;i<o;i++)if(r[i](e,t,n,!0)){a=!0;break}if(e.parentType=i,a)return-1}return e.bMarks[t]+e.tShift[t]}function Ut(e,t,n,r){let i=e.src,a=e.bMarks[t]+e.tShift[t],o=t+1;if(e.sCount[t]-e.blkIndent>=4||i.charCodeAt(a)!==91)return!1;let s=U(e,t),c=``,l=-1,u=++a;for(;a<s;){if(c.length+a-u>Vt*2)return!1;let t=i.charCodeAt(a);if(t===91)return!1;if(t===93){l=a;break}if(t===92&&(t=i.charCodeAt(++a)),t===10&&a<s){let t=W(e,o);if(t<0)return!1;c+=i.slice(u,s),a=u=t,s=U(e,o++)}else a++}if(l<0||i.charCodeAt(l+1)!==58||(c+=i.slice(u,l),c.length>Vt&&Ht(c)>Vt))return!1;for(a=l+2;a<s;){let t=i.charCodeAt(a);if(t===10){let t=W(e,o);if(t<0)break;a=t,s=U(e,o++)}else if(N(t))a++;else break}let d=e.md.helpers.parseLinkDestination(i,a,s);if(!d.ok)return!1;let f=e.md.normalizeLink(d.str);if(!e.md.validateLink(f))return!1;a=d.pos;let p=a,m=s,h=o;for(;a<s;){let t=i.charCodeAt(a);if(t===10){let t=W(e,o);if(t<0)break;a=t,s=U(e,o++)}else if(N(t))a++;else break}let g=a,_=e.md.helpers.parseLinkTitle(i,a,s);for(;_.can_continue;){let t=W(e,o);if(t<0)break;a=t,s=U(e,o++),_=e.md.helpers.parseLinkTitle(i,a,s,_)}let v;for(g!==p&&_.ok?(v=_.str,a=_.pos):(v=``,a=p,s=m,o=h);a<s&&N(i.charCodeAt(a));)a++;if(a<s&&i.charCodeAt(a)!==10&&v)for(v=``,a=p,s=m,o=h;a<s&&N(i.charCodeAt(a));)a++;if(a<s&&i.charCodeAt(a)!==10)return!1;let y=L(c);if(!y)return!1;if(r)return!0;e.env.references===void 0&&(e.env.references={}),e.env.references[y]===void 0&&(e.env.references[y]={title:v,href:f});let b=e.push(`reference_definition`,``,0);b.map=[t,o],b.hidden=!0;let x=Object.create(null);return x.label=y,b.meta=x,e.line=o,!0}var Wt=`address.article.aside.base.basefont.blockquote.body.caption.center.col.colgroup.dd.details.dialog.dir.div.dl.dt.fieldset.figcaption.figure.footer.form.frame.frameset.h1.h2.h3.h4.h5.h6.head.header.hr.html.iframe.legend.li.link.main.menu.menuitem.nav.noframes.ol.optgroup.option.p.param.search.section.summary.table.tbody.td.tfoot.th.thead.title.tr.track.ul`.split(`.`),Gt=`<[A-Za-z][A-Za-z0-9\\-]*(?:\\s+[a-zA-Z_:][a-zA-Z0-9:._-]*(?:\\s*=\\s*(?:[^"'=<>\`\\x00-\\x20]+|'[^']*'|"[^"]*"))?)*\\s*\\/?>`,Kt=`<\\/[A-Za-z][A-Za-z0-9\\-]*\\s*>`;RegExp(`^(?:${Gt}|${Kt}|<!---?>|<!--(?:[^-]|-[^-]|--[^>])*-->|<[?][\\s\\S]*?[?]>|<![A-Za-z][^>]*>|<!\\[CDATA\\[[\\s\\S]*?\\]\\]>)`);var qt=RegExp(`^(?:${Gt}|${Kt})`),G=[[/^<(script|pre|style|textarea)(?=(\s|>|$))/i,/<\/(script|pre|style|textarea)>/i,!0],[/^<!--/,/-->/,!0],[/^<\?/,/\?>/,!0],[/^<![A-Za-z]/,/>/,!0],[/^<!\[CDATA\[/,/\]\]>/,!0],[RegExp(`^</?(${Wt.join(`|`)})(?=(\\s|/?>|$))`,`i`),/^$/,!0],[RegExp(`${qt.source}\\s*$`),/^$/,!1]];function Jt(e,t,n,r){let i=e.bMarks[t]+e.tShift[t],a=e.eMarks[t];if(e.sCount[t]-e.blkIndent>=4||!e.md.options.html||e.src.charCodeAt(i)!==60)return!1;let o=e.src.slice(i,a),s=0;for(;s<G.length&&!G[s][0].test(o);s++);if(s===G.length)return!1;if(r)return G[s][2];let c=t+1,l=G[s][1].test(``);if(!G[s][1].test(o)){for(;c<n&&!(e.sCount[c]<e.blkIndent&&(l||!e.isEmpty(c)));c++)if(i=e.bMarks[c]+e.tShift[c],a=e.eMarks[c],o=e.src.slice(i,a),G[s][1].test(o)){o.length!==0&&c++;break}}e.line=c;let u=e.push(`html_block`,``,0);return u.map=[t,c],u.content=e.getLines(t,c,e.blkIndent,!0),!0}function Yt(e,t,n,r){let i=e.bMarks[t]+e.tShift[t],a=e.eMarks[t];if(e.sCount[t]-e.blkIndent>=4)return!1;let o=e.src.charCodeAt(i);if(o!==35||i>=a)return!1;let s=1;for(o=e.src.charCodeAt(++i);o===35&&i<a&&s<=6;)s++,o=e.src.charCodeAt(++i);if(s>6||i<a&&!N(o))return!1;if(r)return!0;a=e.skipSpacesBack(a,i);let c=e.skipCharsBack(a,35,i);c>i&&N(e.src.charCodeAt(c-1))&&(a=c),e.line=t+1;let l=e.push(`heading_open`,`h${s}`,1);l.markup=`########`.slice(0,s),l.map=[t,e.line];let u=e.push(`inline`,``,0);u.content=R(e.src.slice(i,a)),u.map=[t,e.line],u.children=[];let d=e.push(`heading_close`,`h${s}`,-1);return d.markup=`########`.slice(0,s),!0}function Xt(e,t,n){let r=e.md.block.ruler.getRules(`paragraph`);if(e.sCount[t]-e.blkIndent>=4)return!1;let i=e.parentType;e.parentType=`paragraph`;let a=0,o,s=t+1;for(;s<n&&!e.isEmpty(s);s++){if(e.sCount[s]-e.blkIndent>3)continue;if(e.sCount[s]>=e.blkIndent){let t=e.bMarks[s]+e.tShift[s],n=e.eMarks[s];if(t<n&&(o=e.src.charCodeAt(t),(o===45||o===61)&&(t=e.skipChars(t,o),t=e.skipSpaces(t),t>=n))){a=o===61?1:2;break}}if(e.sCount[s]<0)continue;let t=!1;for(let i=0,a=r.length;i<a;i++)if(r[i](e,s,n,!0)){t=!0;break}if(t)break}if(!a)return e.parentType=i,!1;let c=R(e.getLines(t,s,e.blkIndent,!1));e.line=s+1;let l=e.push(`heading_open`,`h${a}`,1);l.markup=String.fromCharCode(o),l.map=[t,e.line];let u=e.push(`inline`,``,0);u.content=c,u.map=[t,e.line-1],u.children=[];let d=e.push(`heading_close`,`h${a}`,-1);return d.markup=String.fromCharCode(o),e.parentType=i,!0}function Zt(e,t,n){let r=e.md.block.ruler.getRules(`paragraph`),i=e.parentType,a=t+1;for(e.parentType=`paragraph`;a<n&&!e.isEmpty(a);a++){if(e.sCount[a]-e.blkIndent>3||e.sCount[a]<0)continue;let t=!1;for(let i=0,o=r.length;i<o;i++)if(r[i](e,a,n,!0)){t=!0;break}if(t)break}let o=R(e.getLines(t,a,e.blkIndent,!1));e.line=a;let s=e.push(`paragraph_open`,`p`,1);s.map=[t,e.line];let c=e.push(`inline`,``,0);return c.content=o,c.map=[t,e.line],c.children=[],e.push(`paragraph_close`,`p`,-1),e.parentType=i,!0}var K=[[`table`,Mt,[`paragraph`,`reference`]],[`code`,Nt],[`fence`,Pt,[`paragraph`,`reference`,`blockquote`,`list`]],[`blockquote`,Ft,[`paragraph`,`reference`,`blockquote`,`list`]],[`hr`,It,[`paragraph`,`reference`,`blockquote`,`list`]],[`list`,Bt,[`paragraph`,`reference`,`blockquote`]],[`reference`,Ut],[`html_block`,Jt,[`paragraph`,`reference`,`blockquote`]],[`heading`,Yt,[`paragraph`,`reference`,`blockquote`]],[`lheading`,Xt],[`paragraph`,Zt]],Qt=class{constructor(){D(this,`ruler`,new B),D(this,`State`,Ot);for(let e=0;e<K.length;e++)this.ruler.push(K[e][0],K[e][1],{alt:(K[e][2]||[]).slice()})}tokenize(e,t,n){let r=this.ruler.getRules(``),i=r.length,a=e.md.options.maxNesting,o=t,s=!1;for(;o<n&&(e.line=o=e.skipEmptyLines(o),!(o>=n||e.sCount[o]<e.blkIndent));){if(e.level>=a){e.line=n;break}let t=e.line,c=!1;for(let a=0;a<i;a++)if(c=r[a](e,o,n,!1),c){if(t>=e.line)throw Error(`block rule didn't increment state.line`);break}if(!c)throw Error(`none of the block rules matched`);e.tight=!s,e.isEmpty(e.line-1)&&(s=!0),o=e.line,o<n&&e.isEmpty(o)&&(s=!0,o++,e.line=o)}}parse(e,t,n,r){if(!e)return;let i=new this.State(e,t,n,r);this.tokenize(i,i.line,i.lineMax)}},$t=class{constructor(e,t,n,r){D(this,`pos`,0),D(this,`level`,0),D(this,`pending`,``),D(this,`pendingLevel`,0),D(this,`cache`,{}),D(this,`backticks`,{}),D(this,`backticksScanned`,!1),D(this,`skipHtmlSpecial`,!1),D(this,`linkLevel`,0),D(this,`delimiters`,[]),D(this,`_prev_delimiters`,[]),D(this,`Token`,z),this.src=e,this.env=n,this.md=t,this.tokens=r,this.tokens_meta=Array(r.length),this.posMax=this.src.length}pushPending(){let e=new z(`text`,``,0);return e.content=this.pending,e.level=this.pendingLevel,this.tokens.push(e),this.pending=``,e}push(e,t,n){this.pending&&this.pushPending();let r=new z(e,t,n),i;return n<0&&(this.level--,this.delimiters=this._prev_delimiters.pop()),r.level=this.level,n>0&&(this.level++,this._prev_delimiters.push(this.delimiters),this.delimiters=[],i={delimiters:this.delimiters}),this.pendingLevel=this.level,this.tokens.push(r),this.tokens_meta.push(i),r}scanDelims(e,t){let n=this.posMax,r=this.src.charCodeAt(e),i;if(e===0)i=32;else if(e===1)i=this.src.charCodeAt(0),(i&63488)==55296&&(i=65533);else if(i=this.src.charCodeAt(e-1),(i&64512)==56320){let t=this.src.charCodeAt(e-2);i=(t&64512)==55296?65536+(t-55296<<10)+(i-56320):65533}else(i&64512)==55296&&(i=65533);let a=e;for(;a<n&&this.src.charCodeAt(a)===r;)a++;let o=a-e,s=a<n?this.src.charCodeAt(a):32;if((s&64512)==55296){let e=this.src.charCodeAt(a+1);s=(e&64512)==56320?65536+(s-55296<<10)+(e-56320):65533}else(s&64512)==56320&&(s=65533);let c=I(i)||F(i),l=I(s)||F(s),u=P(i),d=P(s),f=!d&&(!l||u||c),p=!u&&(!c||d||l);return{can_open:f&&(t||!p||c),can_close:p&&(t||!f||l),length:o}}};function en(e){switch(e){case 10:case 33:case 35:case 36:case 37:case 38:case 42:case 43:case 45:case 58:case 60:case 61:case 62:case 64:case 91:case 92:case 93:case 94:case 95:case 96:case 123:case 125:case 126:return!0;default:return!1}}function tn(e,t){let n=e.pos;for(;n<e.posMax&&!en(e.src.charCodeAt(n));)n++;return n!==e.pos&&(t||(e.pending+=e.src.slice(e.pos,n)),e.pos=n,!0)}function nn(e){return e>=65&&e<=90||e>=97&&e<=122}function rn(e){return e>=65&&e<=90||e>=97&&e<=122||e>=48&&e<=57||e===43||e===45||e===46}function an(e,t){if(!e.md.options.linkify||e.linkLevel>0)return!1;let n=e.pos,r=e.posMax;if(n+3>r||e.src.charCodeAt(n)!==58||e.src.charCodeAt(n+1)!==47||e.src.charCodeAt(n+2)!==47)return!1;let i=n-Math.min(10,e.pending.length,n),a=n;for(;a>i&&rn(e.src.charCodeAt(a-1));)a--;if(a===n||!nn(e.src.charCodeAt(a)))return!1;let o=n-a,s=e.md.linkify.matchAtStart(e.src.slice(a));if(!s)return!1;let c=s.url;if(c.length<=o)return!1;let l=c.length;for(;l>0&&c.charCodeAt(l-1)===42;)l--;l!==c.length&&(c=c.slice(0,l));let u=e.md.normalizeLink(c);if(!e.md.validateLink(u))return!1;if(!t){e.pending=e.pending.slice(0,-o);let t=e.push(`link_open`,`a`,1);t.attrs=[[`href`,u]],t.markup=`linkify`,t.info=`auto`;let n=e.push(`text`,``,0);n.content=e.md.normalizeLinkText(c);let r=e.push(`link_close`,`a`,-1);r.markup=`linkify`,r.info=`auto`}return e.pos+=c.length-o,!0}function on(e,t){let n=e.pos;if(e.src.charCodeAt(n)!==10)return!1;let r=e.pending.length-1,i=e.posMax;if(!t){if(r>=0&&e.pending.charCodeAt(r)===32){if(r>=1&&e.pending.charCodeAt(r-1)===32){let t=r-1;for(;t>=1&&e.pending.charCodeAt(t-1)===32;)t--;e.pending=e.pending.slice(0,t),e.push(`hardbreak`,`br`,0)}else e.pending=e.pending.slice(0,-1),e.push(`softbreak`,`br`,0)}else e.push(`softbreak`,`br`,0)}for(n++;n<i&&N(e.src.charCodeAt(n));)n++;return e.pos=n,!0}var sn=[];for(let e=0;e<256;e++)sn.push(0);`\\!"#$%&'()*+,./:;<=>?@[]^_\`{|}~-`.split(``).forEach(function(e){sn[e.charCodeAt(0)]=1});function cn(e,t){let n=e.pos,r=e.posMax;if(e.src.charCodeAt(n)!==92||(n++,n>=r))return!1;let i=e.src.charCodeAt(n);if(i===10){for(t||e.push(`hardbreak`,`br`,0),n++;n<r&&(i=e.src.charCodeAt(n),N(i));)n++;return e.pos=n,!0}if(i===32){if(!t){let t=e.push(`text_special`,``,0);t.content=`\\`,t.markup=`\\`,t.info=`escape`}return e.pos=n,!0}let a=e.src[n];if(i>=55296&&i<=56319&&n+1<r){let t=e.src.charCodeAt(n+1);t>=56320&&t<=57343&&(a+=e.src[n+1],n++)}let o=`\\`+a;if(!t){let t=e.push(`text_special`,``,0);t.content=i<256&&sn[i]!==0?a:o,t.markup=o,t.info=`escape`}return e.pos=n+1,!0}function ln(e){let t={},n=0;for(;(n=e.indexOf("`",n))!==-1;){let r=n;for(;e.charCodeAt(++n)===96;);t[n-r]=r}return t}function un(e,t){var n;let r=e.pos;if(e.src.charCodeAt(r)!==96)return!1;let i=e.posMax,a=r+1;for(;a<i&&e.src.charCodeAt(a)===96;)a++;let o=e.src.slice(r,a),s=o.length;if(e.backticksScanned||(e.backticks=ln(e.src),e.backticksScanned=!0),((n=e.backticks[s])==null?-1:n)>=a){let n=a,r;for(;(r=e.src.indexOf("`",n))!==-1&&r<i;){for(n=r+1;e.src.charCodeAt(n)===96;)n++;if(n>i)break;if(n-r===s){if(!t){let t=e.push(`code_inline`,`code`,0);t.markup=o;let n=e.src.slice(a,r).replace(/\n/g,` `);n.startsWith(` `)&&n.endsWith(` `)&&/[^ ]/.test(n)&&(n=n.slice(1,-1)),t.content=n}return e.pos=n,!0}}}return t||(e.pending+=o),e.pos=a,!0}function dn(e,t){let n=e.pos,r=e.src.charCodeAt(n);if(t||r!==126)return!1;let i=e.scanDelims(e.pos,!0),a=i.length,o=String.fromCharCode(r);if(a<2)return!1;let s;a%2&&(s=e.push(`text`,``,0),s.content=o,a--);for(let t=0;t<a;t+=2)s=e.push(`text`,``,0),s.content=o+o,e.delimiters.push({marker:r,length:0,token:e.tokens.length-1,end:-1,open:i.can_open,close:i.can_close});return e.pos+=i.length,!0}function fn(e,t){let n,r=[],i=t.length;for(let a=0;a<i;a++){let i=t[a];if(i.marker!==126||i.end===-1)continue;let o=t[i.end];n=e.tokens[i.token],n.type=`s_open`,n.tag=`s`,n.nesting=1,n.markup=`~~`,n.content=``,n=e.tokens[o.token],n.type=`s_close`,n.tag=`s`,n.nesting=-1,n.markup=`~~`,n.content=``,e.tokens[o.token-1].type===`text`&&e.tokens[o.token-1].content===`~`&&r.push(o.token-1)}for(;r.length;){let t=r.pop(),i=t+1;for(;i<e.tokens.length&&e.tokens[i].type===`s_close`;)i++;i--,t!==i&&(n=e.tokens[i],e.tokens[i]=e.tokens[t],e.tokens[t]=n)}}function pn(e){let t=e.tokens_meta,n=e.tokens_meta.length;fn(e,e.delimiters);for(let i=0;i<n;i++){var r;let n=(r=t[i])==null?void 0:r.delimiters;n&&fn(e,n)}}var mn={tokenize:dn,postProcess:pn};function hn(e,t){let n=e.pos,r=e.src.charCodeAt(n);if(t||r!==95&&r!==42)return!1;let i=e.scanDelims(e.pos,r===42);for(let t=0;t<i.length;t++){let t=e.push(`text`,``,0);t.content=String.fromCharCode(r),e.delimiters.push({marker:r,length:i.length,token:e.tokens.length-1,end:-1,open:i.can_open,close:i.can_close})}return e.pos+=i.length,!0}function gn(e,t){let n=t.length;for(let r=n-1;r>=0;r--){let n=t[r];if(n.marker!==95&&n.marker!==42||n.end===-1)continue;let i=t[n.end],a=r>0&&t[r-1].end===n.end+1&&t[r-1].marker===n.marker&&t[r-1].token===n.token-1&&t[n.end+1].token===i.token+1,o=String.fromCharCode(n.marker),s=e.tokens[n.token];s.type=a?`strong_open`:`em_open`,s.tag=a?`strong`:`em`,s.nesting=1,s.markup=a?o+o:o,s.content=``;let c=e.tokens[i.token];c.type=a?`strong_close`:`em_close`,c.tag=a?`strong`:`em`,c.nesting=-1,c.markup=a?o+o:o,c.content=``,a&&(e.tokens[t[r-1].token].content=``,e.tokens[t[n.end+1].token].content=``,r--)}}function _n(e){let t=e.tokens_meta,n=e.tokens_meta.length;gn(e,e.delimiters);for(let i=0;i<n;i++){var r;let n=(r=t[i])==null?void 0:r.delimiters;n&&gn(e,n)}}var vn={tokenize:hn,postProcess:_n};function yn(e,t){let n,r,i,a,o=``,s=``,c=e.pos,l=!0;if(e.src.charCodeAt(e.pos)!==91)return!1;let u=e.pos,d=e.posMax,f=e.pos+1,p=e.md.helpers.parseLinkLabel(e,e.pos,!0);if(p<0)return!1;let m=p+1;if(m<d&&e.src.charCodeAt(m)===40){for(l=!1,m++;m<d&&(n=e.src.charCodeAt(m),N(n)||n===10);m++);if(m>=d)return!1;if(c=m,i=e.md.helpers.parseLinkDestination(e.src,m,e.posMax),i.ok){for(o=e.md.normalizeLink(i.str),e.md.validateLink(o)?m=i.pos:o=``,c=m;m<d&&(n=e.src.charCodeAt(m),N(n)||n===10);m++);if(i=e.md.helpers.parseLinkTitle(e.src,m,e.posMax),m<d&&c!==m&&i.ok)for(s=i.str,m=i.pos;m<d&&(n=e.src.charCodeAt(m),N(n)||n===10);m++);}(m>=d||e.src.charCodeAt(m)!==41)&&(l=!0),m++}if(l){if(e.env.references===void 0)return!1;if(m<d&&e.src.charCodeAt(m)===91?(c=m+1,m=e.md.helpers.parseLinkLabel(e,m),m>=0?r=e.src.slice(c,m++):m=p+1):m=p+1,r||(r=e.src.slice(f,p)),r=L(r),a=e.env.references[r],!a)return e.pos=u,!1;o=a.href,s=a.title}if(!t){e.pos=f,e.posMax=p;let t=e.push(`link_open`,`a`,1),n=[[`href`,o]];if(t.attrs=n,s&&n.push([`title`,s]),r){let e=Object.create(null);e.label=r,t.meta=e}e.linkLevel++,e.md.inline.tokenize(e),e.linkLevel--,e.push(`link_close`,`a`,-1)}return e.pos=m,e.posMax=d,!0}function bn(e,t){let n,r,i,a,o,s,c,l,u=``,d=e.pos,f=e.posMax;if(e.src.charCodeAt(e.pos)!==33||e.src.charCodeAt(e.pos+1)!==91)return!1;let p=e.pos+2,m=e.md.helpers.parseLinkLabel(e,e.pos+1,!1);if(m<0)return!1;if(a=m+1,a<f&&e.src.charCodeAt(a)===40){for(a++;a<f&&(n=e.src.charCodeAt(a),N(n)||n===10);a++);if(a>=f)return!1;for(l=a,s=e.md.helpers.parseLinkDestination(e.src,a,e.posMax),s.ok&&(u=e.md.normalizeLink(s.str),e.md.validateLink(u)?a=s.pos:u=``),l=a;a<f&&(n=e.src.charCodeAt(a),N(n)||n===10);a++);if(s=e.md.helpers.parseLinkTitle(e.src,a,e.posMax),a<f&&l!==a&&s.ok)for(c=s.str,a=s.pos;a<f&&(n=e.src.charCodeAt(a),N(n)||n===10);a++);else c=``;if(a>=f||e.src.charCodeAt(a)!==41)return e.pos=d,!1;a++}else{if(e.env.references===void 0)return!1;if(a<f&&e.src.charCodeAt(a)===91?(l=a+1,a=e.md.helpers.parseLinkLabel(e,a),a>=0?i=e.src.slice(l,a++):a=m+1):a=m+1,i||(i=e.src.slice(p,m)),i=L(i),o=e.env.references[i],!o)return e.pos=d,!1;u=o.href,c=o.title}if(!t){r=e.src.slice(p,m);let t=[];e.md.inline.parse(r,e.md,e.env,t);let n=e.push(`image`,`img`,0),a=[[`src`,u],[`alt`,``]];if(n.attrs=a,n.children=t,n.content=r,c&&a.push([`title`,c]),i){let e=Object.create(null);e.label=i,n.meta=e}}return e.pos=a,e.posMax=f,!0}var xn=/^([a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*)$/,Sn=/^([a-zA-Z][a-zA-Z0-9+.-]{1,31}):([^<>\x00-\x20]*)$/;function Cn(e,t){let n=e.pos;if(e.src.charCodeAt(n)!==60)return!1;let r=e.pos,i=e.posMax;for(;;){if(++n>=i)return!1;let t=e.src.charCodeAt(n);if(t===60)return!1;if(t===62)break}let a=e.src.slice(r+1,n);if(Sn.test(a)){let n=e.md.normalizeLink(a);if(!e.md.validateLink(n))return!1;if(!t){let t=e.push(`link_open`,`a`,1);t.attrs=[[`href`,n]],t.markup=`autolink`,t.info=`auto`;let r=e.push(`text`,``,0);r.content=e.md.normalizeLinkText(a);let i=e.push(`link_close`,`a`,-1);i.markup=`autolink`,i.info=`auto`}return e.pos+=a.length+2,!0}if(xn.test(a)){let n=e.md.normalizeLink(`mailto:${a}`);if(!e.md.validateLink(n))return!1;if(!t){let t=e.push(`link_open`,`a`,1);t.attrs=[[`href`,n]],t.markup=`autolink`,t.info=`auto`;let r=e.push(`text`,``,0);r.content=e.md.normalizeLinkText(a);let i=e.push(`link_close`,`a`,-1);i.markup=`autolink`,i.info=`auto`}return e.pos+=a.length+2,!0}return!1}function wn(e){return/^<a[>\s]/i.test(e)}function Tn(e){return/^<\/a\s*>/i.test(e)}function En(e){let t=e|32;return t>=97&&t<=122}function Dn(e,t){let n=e.src,r,i;if(n.startsWith(`<!--`,t)){if(n.startsWith(`>`,t+4))return t+5;if(n.startsWith(`->`,t+4))return t+6;r=t+4,i=`-->`}else if(n.startsWith(`<![CDATA[`,t))r=t+9,i=`]]>`;else if(n.charCodeAt(t+1)===63)r=t+2,i=`?>`;else if(En(n.charCodeAt(t+2)))r=t+3,i=`>`;else return-1;if(e.skipHtmlSpecial)return-1;let a=n.indexOf(i,r);return a<0?(e.skipHtmlSpecial=!0,-1):a+i.length}function On(e,t){if(!e.md.options.html)return!1;let n=e.posMax,r=e.pos;if(e.src.charCodeAt(r)!==60||r+2>=n)return!1;let i,a=e.src.charCodeAt(r+1);if(a===33||a===63)i=Dn(e,r);else if(a===47||En(a)){let t=e.src.slice(r).match(qt);i=t?r+t[0].length:-1}else return!1;if(i<0)return!1;if(!t){let t=e.push(`html_inline`,``,0);t.content=e.src.slice(r,i),wn(t.content)&&e.linkLevel++,Tn(t.content)&&e.linkLevel--}return e.pos=i,!0}var kn=/^&#((?:x[a-f0-9]{1,6}|[0-9]{1,7}));/i,An=/^&([a-z][a-z0-9]{1,31});/i;function jn(e,t){let n=e.pos,r=e.posMax;if(e.src.charCodeAt(n)!==38||n+1>=r)return!1;if(e.src.charCodeAt(n+1)===35){let r=e.src.slice(n).match(kn);if(r){if(!t){let t=r[1][0].toLowerCase()===`x`?parseInt(r[1].slice(1),16):parseInt(r[1],10),n=e.push(`text_special`,``,0);n.content=Me(t)?A(t):A(65533),n.markup=r[0],n.info=`entity`}return e.pos+=r[0].length,!0}}else{let r=e.src.slice(n).match(An);if(r){let n=Oe(r[0]);if(n!==r[0]){if(!t){let t=e.push(`text_special`,``,0);t.content=n,t.markup=r[0],t.info=`entity`}return e.pos+=r[0].length,!0}}}return!1}function Mn(e){let t={},n=e.length;if(!n)return;let r=0,i=-2,a=[];for(let o=0;o<n;o++){let n=e[o];if(a.push(0),(e[r].marker!==n.marker||i!==n.token-1)&&(r=o),i=n.token,n.length=n.length||0,!n.close)continue;t.hasOwnProperty(n.marker)||(t[n.marker]=[-1,-1,-1,-1,-1,-1]);let s=t[n.marker][(n.open?3:0)+n.length%3],c=r-a[r]-1,l=c;for(;c>s;c-=a[c]+1){let t=e[c];if(t.marker===n.marker&&t.open&&t.end<0){let r=!1;if((t.close||n.open)&&(t.length+n.length)%3==0&&(t.length%3!=0||n.length%3!=0)&&(r=!0),!r){let r=c>0&&!e[c-1].open?a[c-1]+1:0;a[o]=o-c+r,a[c]=r,n.open=!1,t.end=o,t.close=!1,l=-1,i=-2;break}}}l!==-1&&(t[n.marker][(n.open?3:0)+(n.length||0)%3]=l)}}function Nn(e){let t=e.tokens_meta,n=e.tokens_meta.length;Mn(e.delimiters);for(let e=0;e<n;e++){var r;let n=(r=t[e])==null?void 0:r.delimiters;n&&Mn(n)}}function Pn(e){let t,n,r=0,i=e.tokens,a=e.tokens.length;for(t=n=0;t<a;t++)i[t].nesting<0&&r--,i[t].level=r,i[t].nesting>0&&r++,i[t].type===`text`&&t+1<a&&i[t+1].type===`text`?i[t+1].content=i[t].content+i[t+1].content:(t!==n&&(i[n]=i[t]),n++);t!==n&&(i.length=n)}var Fn=[[`text`,tn],[`linkify`,an],[`newline`,on],[`escape`,cn],[`backticks`,un],[`strikethrough`,mn.tokenize],[`emphasis`,vn.tokenize],[`link`,yn],[`image`,bn],[`autolink`,Cn],[`html_inline`,On],[`entity`,jn]],In=[[`balance_pairs`,Nn],[`strikethrough`,mn.postProcess],[`emphasis`,vn.postProcess],[`fragments_join`,Pn]],Ln=class{constructor(){D(this,`ruler`,new B),D(this,`ruler2`,new B),D(this,`State`,$t);for(let e=0;e<Fn.length;e++)this.ruler.push(Fn[e][0],Fn[e][1]);for(let e=0;e<In.length;e++)this.ruler2.push(In[e][0],In[e][1])}skipToken(e){let t=e.pos,n=this.ruler.getRules(``),r=n.length,i=e.md.options.maxNesting,a=e.cache;if(a[t]!==void 0){e.pos=a[t];return}let o=!1;if(e.level<i){for(let i=0;i<r;i++)if(e.level++,o=n[i](e,!0),e.level--,o){if(t>=e.pos)throw Error(`inline rule didn't increment state.pos`);break}}else e.pos=e.posMax;o||e.pos++,a[t]=e.pos}tokenize(e){let t=this.ruler.getRules(``),n=t.length,r=e.posMax,i=e.md.options.maxNesting;for(;e.pos<r;){let a=e.pos,o=!1;if(e.level<i){for(let r=0;r<n;r++)if(o=t[r](e,!1),o){if(a>=e.pos)throw Error(`inline rule didn't increment state.pos`);break}}if(o){if(e.pos>=r)break}else e.pending+=e.src[e.pos++]}e.pending&&e.pushPending()}parse(e,t,n,r){let i=new this.State(e,t,n,r);this.tokenize(i);let a=this.ruler2.getRules(``),o=a.length;for(let e=0;e<o;e++)a[e](i)}};function Rn(e,t){var n=Object.keys(e);if(Object.getOwnPropertySymbols){var r=Object.getOwnPropertySymbols(e);t&&(r=r.filter(function(t){return Object.getOwnPropertyDescriptor(e,t).enumerable})),n.push.apply(n,r)}return n}function q(e){for(var t=1;t<arguments.length;t++){var n=arguments[t]==null?{}:arguments[t];t%2?Rn(Object(n),!0).forEach(function(t){D(e,t,n[t])}):Object.getOwnPropertyDescriptors?Object.defineProperties(e,Object.getOwnPropertyDescriptors(n)):Rn(Object(n)).forEach(function(t){Object.defineProperty(e,t,Object.getOwnPropertyDescriptor(n,t))})}return e}function zn(e,t){if(e==null)return{};var n={};for(var r in e)if({}.hasOwnProperty.call(e,r)){if(t.includes(r))continue;n[r]=e[r]}return n}function Bn(e,t){if(e==null)return{};var n,r,i=zn(e,t);if(Object.getOwnPropertySymbols){var a=Object.getOwnPropertySymbols(e);for(r=0;r<a.length;r++)n=a[r],t.includes(n)||{}.propertyIsEnumerable.call(e,n)&&(i[n]=e[n])}return i}var Vn=[`rebuilder`],Hn=class{constructor(e={}){D(this,`src_Any`,C.source),D(this,`src_Cc`,ee.source),D(this,`src_Z`,ie.source),D(this,`src_P`,ne.source),D(this,`src_ZPCc`,[this.src_Z,this.src_P,this.src_Cc].join(`|`)),D(this,`src_ZCc`,[this.src_Z,this.src_Cc].join(`|`)),D(this,`cache`,{}),D(this,`opts`,{maxLength:1e4,urlAuth:!1,schema_names:[]}),this.opts=q(q({},this.opts),e)}set(e={}){return this.opts=q(q({},this.opts),e),this.cache={},this}escapeRE(e){return e.replace(/[.?*+^$[\]\\(){}|-]/g,`\\$&`)}nestedPairRE(e,t,n=4){let r=this.escapeRE(e),i=this.escapeRE(t),a=`(?:(?!${this.src_ZCc}|${r}|${i}).)`,o=`${r}${a}{0,1000}${i}`;for(let e=2;e<=n;e++)o=`${r}(?:${a}|${o}){0,1000}${i}`;return o}get_text_separators(){var e,t;return(t=(e=this.cache).text_separators)==null?e.text_separators=/[><\uff5c]/:t}get_pseudo_letter(){var e,t;return(t=(e=this.cache).src_pseudo_letter)==null?e.src_pseudo_letter=RegExp(`(?:(?!${this.get_text_separators().source}|${this.src_ZPCc})${this.src_Any})`):t}get_ipv4_addr(){var e,t;return(t=(e=this.cache).src_ip4)==null?e.src_ip4=RegExp(`(?:(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9][0-9]|[0-9])[.]){3}(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9][0-9]|[0-9])`):t}get_ipv6_addr(){var e,t;let n=`[0-9A-Fa-f]{1,4}`,r=`(?:(?:${n}:${n})|${this.get_ipv4_addr().source})`;return(t=(e=this.cache).src_ip6_addr)==null?e.src_ip6_addr=RegExp(`(?:(?:${n}:){6}${r}|::(?:${n}:){5}${r}|(?:${n})?::(?:${n}:){4}${r}|(?:(?:${n}:){0,1}${n})?::(?:${n}:){3}${r}|(?:(?:${n}:){0,2}${n})?::(?:${n}:){2}${r}|(?:(?:${n}:){0,3}${n})?::${n}:${r}|(?:(?:${n}:){0,4}${n})?::${r}|(?:(?:${n}:){0,5}${n})?::${n}|(?:(?:${n}:){0,6}${n})?::)`):t}get_ipv6_url_host(){var e,t;return(t=(e=this.cache).src_ip6_host)==null?e.src_ip6_host=RegExp(`\\[${this.get_ipv6_addr().source}\\]`):t}get_ipv6_mail_host(){var e,t;return(t=(e=this.cache).src_ipv6_mail_host)==null?e.src_ipv6_mail_host=RegExp(`\\[IPv6:${this.get_ipv6_addr().source}\\]`):t}get_auth(){var e,t;return(t=(e=this.cache).src_auth)==null?e.src_auth=RegExp(`(?:(?:(?!${this.src_ZCc}|[@/\\[\\]()]).){1,50}@)?`):t}get_port(){var e,t;return(t=(e=this.cache).src_port)==null?e.src_port=RegExp(`(?::(?:6(?:[0-4]\\d{3}|5(?:[0-4]\\d{2}|5(?:[0-2]\\d|3[0-5])))|[1-5]?\\d{1,4}))?`):t}get_host_terminator(){var e,t;return(t=(e=this.cache).src_host_terminator)==null?e.src_host_terminator=RegExp(`(?=$|${this.get_text_separators().source}|${this.src_ZPCc})(?!${this.opts[`---`]?`-(?!--)|`:`-|`}_|:\\d|\\.-|\\.(?!$|${this.src_ZPCc}))`):t}get_path_terminator(){var e,t;return(t=(e=this.cache).src_path_terminator)==null?e.src_path_terminator=RegExp(`${this.src_ZPCc}|${this.get_text_separators().source}`):t}get_path(){var e,t;return(t=(e=this.cache).src_path)==null?e.src_path=RegExp(`(?:[/?#](?:${this.nestedPairRE(`[`,`]`)}|${this.nestedPairRE(`(`,`)`)}|${this.nestedPairRE(`{`,`}`)}|\\"(?:(?!${this.src_ZCc}|["]).){1,100}\\"|\\'(?:(?!${this.src_ZCc}|[']).){1,100}\\'|\\'(?=${this.get_pseudo_letter().source}|[-])|\\.{2,20}[:]?[a-zA-Z0-9%/&]|\\.(?!${this.src_ZCc}|[.]|$)|`+(this.opts[`---`]?`\\-(?!--(?:[^-]|$))(?:-{0,19})|`:`\\-{1,20}|`)+`,(?!${this.src_ZCc}|$)|;(?!${this.src_ZCc}|$)|\\!{1,20}(?!${this.src_ZCc}|[!]|$)|\\?(?!${this.src_ZCc}|[?]|$)|`+this.get_path_extra().source+`[\\\\/:%@#&=_~*]|(?!${this.get_path_terminator().source}).){1,${this.opts.maxLength}}|\\/)?`):t}get_mail_name(){var e,t;return(t=(e=this.cache).src_mail_name)==null?e.src_mail_name=RegExp("[-!#$%&'*+/=?^_`{|}~a-zA-Z0-9](?:[-!#$%&'*+/=?^_`{|}~a-zA-Z0-9]|[.](?=[-!#$%&'*+/=?^_`{|}~a-zA-Z0-9])){0,63}"):t}get_xn(){var e,t;return(t=(e=this.cache).src_xn)==null?e.src_xn=RegExp(`xn--[a-z0-9\\-]{1,59}`):t}get_tld(){if(this.cache.tld)return this.cache.tld;let e=[...new Set(this.opts.tlds||[])].sort().reverse().join(`|`);return this.cache.tld=RegExp(`${e||`$#none#$`}|${this.get_xn().source}`),this.cache.tld}get_domain_root(){var e,t;return(t=(e=this.cache).src_domain_root)==null?e.src_domain_root=RegExp(`(?:`+this.get_xn().source+`|${this.get_pseudo_letter().source}{1,63})`):t}get_domain(){var e,t;return(t=(e=this.cache).src_domain)==null?e.src_domain=RegExp(`(?:`+this.get_xn().source+`|(?:${this.get_pseudo_letter().source})|(?:${this.get_pseudo_letter().source}(?:-|${this.get_pseudo_letter().source}){0,61}${this.get_pseudo_letter().source}))`):t}get_url_host_port(){var e,t;return(t=(e=this.cache).url_host_port)==null?e.url_host_port=RegExp(`(?:`+this.get_ipv6_url_host().source+`|(?:(?:(?:${this.get_domain().source})\\.){0,10}${this.get_domain().source}))`+this.get_port().source+this.get_host_terminator().source):t}get_fuzzy_url_host_port(){var e,t;return(t=(e=this.cache).fuzzy_url_host_port)==null?e.fuzzy_url_host_port=RegExp(`(?:`+(this.opts.fuzzyIP?this.get_ipv4_addr().source+`|`:``)+`(?:(?:(?:${this.get_domain().source})\\.){1,10}(?:${this.get_tld().source})))`+this.get_host_terminator().source):t}get_mail_host(){var e,t;return(t=(e=this.cache).src_mail_host)==null?e.src_mail_host=RegExp(`(?:`+this.get_ipv6_mail_host().source+`|(?:(?:(?:${this.get_domain().source})\\.){0,4}${this.get_domain().source}))`+this.get_host_terminator().source):t}get_fuzzy_mail_host(){var e,t;return(t=(e=this.cache).src_fuzzy_mail_host)==null?e.src_fuzzy_mail_host=RegExp(`(?:`+this.get_ipv6_mail_host().source+`|(?:(?:(?:${this.get_domain().source})[.]){1,4}${this.get_domain_root().source}))`+this.get_host_terminator().source):t}get_path_extra(){var e,t;return(t=(e=this.cache).src_path_extra)==null?e.src_path_extra=RegExp(``):t}get_fuzzy_mail_host_search(){var e,t;return(t=(e=this.cache).mail_fuzzy_host_search)==null?e.mail_fuzzy_host_search=RegExp(`@${this.get_fuzzy_mail_host().source}`,`ig`):t}get_fuzzy_link_search(){var e,t;return(t=(e=this.cache).link_fuzzy_search)==null?e.link_fuzzy_search=RegExp(`(^|(?![.:/\\-_@])(?:[$+<=>^\`|\uff5c]|${this.src_ZPCc}))(?:(?![$+<=>^\`|\uff5c])${this.get_fuzzy_url_host_port().source}${this.get_path().source})`,`ig`):t}get_http_validator(){var e,t;return(t=(e=this.cache).http_validator)==null?e.http_validator=RegExp(`\\/\\/`+(this.opts.urlAuth?this.get_auth().source:``)+this.get_url_host_port().source+this.get_path().source,`iy`):t}get_relative_proto_validator(){var e,t;return(t=(e=this.cache).relative_proto_validator)==null?e.relative_proto_validator=RegExp((this.opts.urlAuth?this.get_auth().source:``)+`(?:localhost|${this.get_ipv6_url_host().source}|(?:(?:${this.get_domain().source})[.]){1,10}${this.get_domain_root().source})`+this.get_port().source+this.get_host_terminator().source+this.get_path().source,`iy`):t}get_mail_name_validator(){var e,t;return(t=(e=this.cache).mail_name_validator)==null?e.mail_name_validator=RegExp(`(?:^|${this.get_text_separators().source}|"|\\(|${this.src_ZCc})(${this.get_mail_name().source})$`):t}get_mailto_validator(){var e,t;return(t=(e=this.cache).mailto_validator)==null?e.mailto_validator=RegExp(`${this.get_mail_name().source}@${this.get_mail_host().source}`,`iy`):t}get_schema_names(){var e,t;return(t=(e=this.cache).schema_names)==null?e.schema_names=new RegExp((this.opts.schema_names||[]).map(e=>this.escapeRE(e)).join(`|`)):t}get_schema_search(){var e,t;return(t=(e=this.cache).schema_search)==null?e.schema_search=RegExp(`(^|(?!_)(?:[><\uff5c]|${this.src_ZPCc}))(${this.get_schema_names().source})`,`ig`):t}get_schema_at_start(){var e,t;return(t=(e=this.cache).schema_at_start)==null?e.schema_at_start=RegExp(`^${this.get_schema_search().source}`,`i`):t}},Un={validate:(e,t,n)=>{let r=n.re.get_http_validator();r.lastIndex=t;let i=r.exec(e);return i?i[0].length:0},normalize:(e,t)=>t.normalize(e)},Wn={"http:":Un,"https:":Un,"ftp:":Un,"//":{validate:function(e,t,n){let r=n.re.get_relative_proto_validator();r.lastIndex=t;let i=r.exec(e);return i?t>=3&&e[t-3]===`:`||t>=3&&e[t-3]===`/`?0:i[0].length:0},normalize:(e,t)=>t.normalize(e)},"mailto:":{validate:function(e,t,n){let r=n.re.get_mailto_validator();r.lastIndex=t;let i=r.exec(e);return i?i[0].length:0},normalize:(e,t)=>t.normalize(e)}},Gn=`a:cdefgilmnoqrstuwxz|b:abdefghijmnorstvwyz|c:acdfghiklmnoruvwxyz|d:ejkmoz|e:cegrstu|f:ijkmor|g:abdefghilmnpqrstuwy|h:kmnrtu|i:delmnoqrst|j:emop|k:eghimnprwyz|l:abcikrstuvy|m:acdeghklmnopqrstuvwxyz|n:acefgilopruz|o:m|p:aefghklmnrstwy|q:a|r:eosuw|s:abcdeghijklmnortuvxyz|t:cdfghjklmnortvwz|u:agksyz|v:aceginu|w:fs|y:et|z:amw`,Kn=`biz|com|edu|gov|net|org|pro|web|xxx|aero|asia|coop|info|museum|name|shop|рф`;function qn(){let e=Kn.split(`|`);return Gn.split(`|`).forEach(t=>{let n=t.indexOf(`:`),r=t.slice(0,n);for(let i of t.slice(n+1))e.push(r+i)}),e}var Jn={fuzzyLink:!1,fuzzyEmail:!0,fuzzyIP:!1,"---":!1,tlds:qn(),urlAuth:!1,maxLength:1e4},Yn=class{constructor(e,t,n,r){D(this,`schema`,void 0),D(this,`index`,void 0),D(this,`lastIndex`,void 0),D(this,`raw`,void 0),D(this,`text`,void 0),D(this,`url`,void 0);let i=e.slice(n,r);this.schema=t.toLowerCase(),this.index=n,this.lastIndex=r,this.raw=i,this.text=i,this.url=i}},Xn=class{constructor(e={}){D(this,`__opts__`,void 0),D(this,`__schemas__`,void 0),D(this,`re`,void 0);let{rebuilder:t}=e,n=Bn(e,Vn);this.__opts__=q(q({},Jn),n),this.__schemas__=q({},Wn),this.re=t||new Hn,this.re.set(q(q({},this.__opts__),{},{schema_names:Object.keys(this.__schemas__)}))}add(e,t=null){if(!t)delete this.__schemas__[e];else{let n=q({normalize:(e,t)=>t.normalize(e)},t);this.__schemas__[e]=n}return this.re.set(q(q({},this.__opts__),{},{schema_names:Object.keys(this.__schemas__)})),this}set(e={}){return this.__opts__=q(q({},this.__opts__),e),this.re.set(q(q({},this.__opts__),{},{schema_names:Object.keys(this.__schemas__)})),this}test(e){if(!e.length)return!1;let t,n;for(n=this.re.get_schema_search(),n.lastIndex=0;(t=n.exec(e))!==null;)if(this.testSchemaAt(e,t[2],n.lastIndex))return!0;if(this.__opts__.fuzzyLink&&this.__schemas__[`http:`]&&(n=this.re.get_fuzzy_link_search(),n.lastIndex=0,n.exec(e)!==null))return!0;if(this.__opts__.fuzzyEmail&&this.__schemas__[`mailto:`]&&e.indexOf(`@`)>=0){let n=this.re.get_fuzzy_mail_host_search(),r=this.re.get_mail_name_validator();for(n.lastIndex=0;(t=n.exec(e))!==null;){let n=e.slice(Math.max(0,t.index-65),t.index);if(r.test(n))return!0}}return!1}testSchemaAt(e,t,n){return this.__schemas__[t.toLowerCase()]?this.__schemas__[t.toLowerCase()].validate(e.slice(0,n+this.__opts__.maxLength),n,this):0}match(e){let t=[],n=this.re.get_schema_search(),r,i,a,o,s,c,l=!1,u=!1,d=!1,f=0;if(!e.length)return null;for(n.lastIndex=0,this.__opts__.fuzzyLink&&this.__schemas__[`http:`]&&(r=this.re.get_fuzzy_link_search(),r.lastIndex=0),this.__opts__.fuzzyEmail&&this.__schemas__[`mailto:`]&&(i=this.re.get_fuzzy_mail_host_search(),i.lastIndex=0,a=this.re.get_mail_name_validator());;){let p=Math.max(f-1,0);if(i&&a&&!d&&(!s||s.index<f))for(i.lastIndex<p&&(i.lastIndex=p);;){let t=i.exec(e);if(!t){d=!0,s=void 0;break}let n=a.exec(e.slice(Math.max(0,t.index-65),t.index));if(n){if(s={schema:`mailto:`,index:t.index-n[1].length,lastIndex:t.index+t[0].length},s.index>=f)break;i.lastIndex<p&&(i.lastIndex=p)}}if(r&&!u&&(!o||o.index<f))for(r.lastIndex<p&&(r.lastIndex=p);;){let t=r.exec(e);if(!t){u=!0,o=void 0;break}if(o={schema:``,index:t.index+t[1].length,lastIndex:t.index+t[0].length},o.index>=f)break;r.lastIndex<p&&(r.lastIndex=p)}let m=s;(!m||o&&(o.index<m.index||o.index===m.index&&o.lastIndex>m.lastIndex))&&(m=o);let h;if(!l)for(;;){if(!c){n.lastIndex<p&&(n.lastIndex=p);let t=n.exec(e);if(!t){l=!0;break}c={schema:t[2],index:t.index+t[1].length,lastIndex:t.index+t[0].length}}if(c.index<f){c=void 0;continue}if(m&&c.index>m.index)break;let t=c;c=void 0;let r=this.testSchemaAt(e,t.schema,t.lastIndex);if(r){h={schema:t.schema,index:t.index,lastIndex:t.lastIndex+r};break}}let g=h;if((!g||s&&(s.index<g.index||s.index===g.index&&s.lastIndex>g.lastIndex))&&(g=s),(!g||o&&(o.index<g.index||o.index===g.index&&o.lastIndex>g.lastIndex))&&(g=o),!g)break;g===s?s=void 0:g===o&&(o=void 0);let _=new Yn(e,g.schema,g.index,g.lastIndex);_.schema?this.__schemas__[_.schema].normalize(_,this):this.normalize(_),t.push(_),f=g.lastIndex}return t.length?t:null}matchAtStart(e){if(!e.length)return null;let t=this.re.get_schema_at_start().exec(e);if(!t)return null;let n=this.testSchemaAt(e,t[2],t[0].length);if(!n)return null;let r=new Yn(e,t[2],t.index+t[1].length,t.index+t[0].length+n);return this.__schemas__[r.schema].normalize(r,this),r}tlds(e,t=!1){return e=Array.isArray(e)?e:[e],t?this.__opts__.tlds=this.__opts__.tlds.concat(e):this.__opts__.tlds=e,this.re.set(q(q({},this.__opts__),{},{schema_names:Object.keys(this.__schemas__)})),this}normalize(e){e.schema||(e.url=`http://${e.url}`),e.schema===`mailto:`&&!/^mailto:/i.test(e.url)&&(e.url=`mailto:${e.url}`)}},J=2147483647,Y=36,Zn=1,X=26,Qn=38,$n=700,er=72,tr=128,nr=`-`,rr=/^xn--/,ir=/[^\0-\x7F]/,ar=/[\x2E\u3002\uFF0E\uFF61]/g,or={overflow:`Overflow: input needs wider integers to process`,"not-basic":`Illegal input >= 0x80 (not a basic code point)`,"invalid-input":`Invalid input`},sr=35,Z=Math.floor,cr=String.fromCharCode;function Q(e){throw RangeError(or[e])}function lr(e,t){let n=[],r=e.length;for(;r--;)n[r]=t(e[r]);return n}function ur(e,t){let n=e.split(`@`),r=``;n.length>1&&(r=n[0]+`@`,e=n[1]),e=e.replace(ar,`.`);let i=lr(e.split(`.`),t).join(`.`);return r+i}function dr(e){let t=[],n=0,r=e.length;for(;n<r;){let i=e.charCodeAt(n++);if(i>=55296&&i<=56319&&n<r){let r=e.charCodeAt(n++);(r&64512)==56320?t.push(((i&1023)<<10)+(r&1023)+65536):(t.push(i),n--)}else t.push(i)}return t}var fr=e=>String.fromCodePoint(...e),pr=function(e){return e>=48&&e<58?26+(e-48):e>=65&&e<91?e-65:e>=97&&e<123?e-97:Y},mr=function(e,t){return e+22+75*(e<26)-((t!=0)<<5)},hr=function(e,t,n){let r=0;for(e=n?Z(e/$n):e>>1,e+=Z(e/t);e>455;r+=Y)e=Z(e/sr);return Z(r+36*e/(e+Qn))},gr=function(e){let t=[],n=e.length,r=0,i=tr,a=er,o=e.lastIndexOf(nr);o<0&&(o=0);for(let n=0;n<o;++n)e.charCodeAt(n)>=128&&Q(`not-basic`),t.push(e.charCodeAt(n));for(let s=o>0?o+1:0;s<n;){let o=r;for(let t=1,i=Y;;i+=Y){s>=n&&Q(`invalid-input`);let o=pr(e.charCodeAt(s++));o>=Y&&Q(`invalid-input`),o>Z((J-r)/t)&&Q(`overflow`),r+=o*t;let c=i<=a?Zn:i>=a+X?X:i-a;if(o<c)break;let l=Y-c;t>Z(J/l)&&Q(`overflow`),t*=l}let c=t.length+1;a=hr(r-o,c,o==0),Z(r/c)>J-i&&Q(`overflow`),i+=Z(r/c),r%=c,t.splice(r++,0,i)}return String.fromCodePoint(...t)},_r=function(e){let t=[];e=dr(e);let n=e.length,r=tr,i=0,a=er;for(let n of e)n<128&&t.push(cr(n));let o=t.length,s=o;for(o&&t.push(nr);s<n;){let n=J;for(let t of e)t>=r&&t<n&&(n=t);let c=s+1;n-r>Z((J-i)/c)&&Q(`overflow`),i+=(n-r)*c,r=n;for(let n of e)if(n<r&&++i>J&&Q(`overflow`),n===r){let e=i;for(let n=Y;;n+=Y){let r=n<=a?Zn:n>=a+X?X:n-a;if(e<r)break;let i=e-r,o=Y-r;t.push(cr(mr(r+i%o,0))),e=Z(i/o)}t.push(cr(mr(e,0))),a=hr(i,c,s===o),i=0,++s}++i,++r}return t.join(``)},vr={version:`2.3.1`,ucs2:{decode:dr,encode:fr},decode:gr,encode:_r,toASCII:function(e){return ur(e,function(e){return ir.test(e)?`xn--`+_r(e):e})},toUnicode:function(e){return ur(e,function(e){return rr.test(e)?gr(e.slice(4).toLowerCase()):e})}},yr={default:{options:{html:!1,xhtmlOut:!1,breaks:!1,langPrefix:`language-`,linkify:!1,typographer:!1,quotes:`“”‘’`,highlight:null,maxNesting:100},components:{core:{},block:{},inline:{}}},zero:{options:{html:!1,xhtmlOut:!1,breaks:!1,langPrefix:`language-`,linkify:!1,typographer:!1,quotes:`“”‘’`,highlight:null,maxNesting:20},components:{core:{rules:[`normalize`,`block`,`strip_references`,`inline`,`text_join`]},block:{rules:[`paragraph`]},inline:{rules:[`text`],rules2:[`balance_pairs`,`fragments_join`]}}},commonmark:{options:{html:!0,xhtmlOut:!0,breaks:!1,langPrefix:`language-`,linkify:!1,typographer:!1,quotes:`“”‘’`,highlight:null,maxNesting:20},components:{core:{rules:[`normalize`,`block`,`strip_references`,`inline`,`text_join`]},block:{rules:[`blockquote`,`code`,`fence`,`heading`,`hr`,`html_block`,`lheading`,`list`,`reference`,`paragraph`]},inline:{rules:[`autolink`,`backticks`,`emphasis`,`entity`,`escape`,`html_inline`,`image`,`link`,`newline`,`text`],rules2:[`balance_pairs`,`emphasis`,`fragments_join`]}}}},br=/^(vbscript|javascript|file|data):/,xr=/^data:image\/(gif|png|jpeg|webp);/,Sr=[`http:`,`https:`,`mailto:`],$=class{validateLink(e){let t=e.trim().toLowerCase();return!br.test(t)||xr.test(t)}normalizeLink(e){let t=b(e,!0);if(t.hostname&&(!t.protocol||Sr.indexOf(t.protocol)>=0))try{t.hostname=vr.toASCII(t.hostname)}catch(e){}return t.auth&&(t.auth=s(t.auth)),t.hostname&&(t.hostname=s(t.hostname)),t.pathname&&(t.pathname=s(t.pathname)),t.search&&(t.search=s(t.search)),t.hash&&(t.hash=s(t.hash)),c(t)}normalizeLinkText(e){let t=b(e,!0);if(t.hostname&&(!t.protocol||Sr.indexOf(t.protocol)>=0))try{t.hostname=vr.toUnicode(t.hostname)}catch(e){}return i(c(t),i.defaultChars+`%`)}constructor(...e){D(this,`inline`,new Ln),D(this,`block`,new Qt),D(this,`core`,new Dt),D(this,`renderer`,new Ze),D(this,`linkify`,new Xn),D(this,`utils`,ke),D(this,`helpers`,Object.assign({},Xe));let[t,n]=e;typeof t==`string`?(this.configure(t),n&&this.set(n)):(this.configure(`default`),this.set(t||{}))}set(e){return Object.assign(this.options,e),this}configure(e){let t;if(typeof e==`string`){let n=e;if(t=yr[n],!t)throw Error(`Wrong 'markdown-it' preset "${n}", check name`)}else t=e;if(!t)throw Error("Wrong `markdown-it` preset, can't be empty");t.options&&(this.options=q({},t.options));let n=t.components;if(n){var r;[`core`,`block`,`inline`].forEach(e=>{var t;let r=(t=n[e])==null?void 0:t.rules;r&&this[e].ruler.enableOnly(r)});let e=(r=n.inline)==null?void 0:r.rules2;e&&this.inline.ruler2.enableOnly(e)}return this}enable(e,t=!1){let n=[];Array.isArray(e)||(e=[e]),[`core`,`block`,`inline`].forEach(t=>{n=n.concat(this[t].ruler.enable(e,!0))}),n=n.concat(this.inline.ruler2.enable(e,!0));let r=e.filter(e=>n.indexOf(e)<0);if(r.length&&!t)throw Error(`MarkdownIt. Failed to enable unknown rule(s): ${r}`);return this}disable(e,t=!1){let n=[];Array.isArray(e)||(e=[e]),[`core`,`block`,`inline`].forEach(t=>{n=n.concat(this[t].ruler.disable(e,!0))}),n=n.concat(this.inline.ruler2.disable(e,!0));let r=e.filter(e=>n.indexOf(e)<0);if(r.length&&!t)throw Error(`MarkdownIt. Failed to disable unknown rule(s): ${r}`);return this}use(e,...t){return e.apply(e,[this,...t]),this}parse(e,t){if(typeof e!=`string`)throw Error(`Input data should be a String`);let n=new this.core.State(e,this,t);return this.core.process(n),n.tokens}render(e,t={}){return this.renderer.render(this.parse(e,t),this.options,t)}parseInline(e,t){let n=new this.core.State(e,this,t);return n.inlineMode=!0,this.core.process(n),n.tokens}renderInline(e,t={}){return this.renderer.render(this.parseInline(e,t),this.options,t)}};return D($,`Token`,z),D($,`Ruler`,B),D($,`Renderer`,Ze),D($,`ParserCore`,Dt),D($,`StateCore`,Qe),D($,`ParserBlock`,Qt),D($,`StateBlock`,Ot),D($,`ParserInline`,Ln),D($,`StateInline`,$t),Ae($)});
//# sourceMappingURL=markdown-it.umd.min.js.map
;
'use strict';
const createMarkdownComponent = (() => {
    const md = window.markdownit({ html: false, linkify: true, breaks: true });
    md.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
    const tags = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'strong', 'em', 's', 'ol', 'ul', 'li',
        'table', 'thead', 'tbody', 'tr', 'th', 'td']);
    function add(parent, tag, text) {
        const el = document.createElement(tag);
        if (text !== undefined)
            el.textContent = text;
        parent.append(el);
        return el;
    }
    function codeBlock(parent, token, open) {
        const group = add(parent, 'div');
        group.className = 'code';
        const bar = add(group, 'div');
        bar.className = 'codebar';
        add(bar, 'span', token.info?.split(/\s/)[0] || 'text');
        const copy = add(bar, 'button', 'Copy');
        copy.className = 'quiet';
        copy.onclick = async () => {
            try {
                await navigator.clipboard.writeText(token.content);
                copy.textContent = 'Copied';
            }
            catch {
                copy.textContent = 'Select code manually';
            }
        };
        const code = add(add(group, 'pre'), 'code');
        const urls = md.linkify.match(token.content) || [];
        let start = 0;
        for (const url of urls) {
            if (!/^https?:$/i.test(url.schema))
                continue;
            code.append(document.createTextNode(token.content.slice(start, url.index)));
            target(code, url.url, open).textContent = url.raw;
            start = url.lastIndex;
        }
        code.append(document.createTextNode(token.content.slice(start)));
    }
    function target(parent, href, open) {
        if (open === 'external') {
            if (!/^https?:\/\//i.test(href) || !URL.canParse(href))
                return add(parent, 'span');
            const link = document.createElement('a');
            link.className = 'inline-link';
            link.href = href;
            link.title = href;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            parent.append(link);
            return link;
        }
        if (!open || !href || /^(?!(?:https?|file):)[a-z][\w+.-]*:|^\/\//i.test(href))
            return add(parent, 'span');
        const link = add(parent, 'button');
        link.className = 'inline-link';
        link.title = href;
        link.onclick = () => open(href);
        return link;
    }
    function tokens(parent, items, open) {
        const stack = [parent];
        for (const token of items) {
            const current = stack.at(-1);
            if (token.hidden)
                continue;
            if (token.nesting === -1) {
                if (stack.length > 1)
                    stack.pop();
                continue;
            }
            if (token.nesting === 1) {
                if (token.type === 'link_open') {
                    stack.push(target(current, token.attrGet('href'), open));
                }
                else {
                    const el = add(current, tags.has(token.tag) ? token.tag : 'span');
                    if (token.tag === 'ol')
                        el.start = Number(token.attrGet('start')) || 1;
                    stack.push(el);
                }
                continue;
            }
            switch (token.type) {
                case 'inline':
                    tokens(current, token.children, open);
                    break;
                case 'hardbreak':
                case 'softbreak':
                    add(current, 'br');
                    break;
                case 'hr':
                    add(current, 'hr');
                    break;
                case 'code_inline': {
                    const pathLike = /^(?:~\/|\/|\.\.?\/|[\w.-]+\/[\w./-]+|[\w.-]+\.\w+$)/.test(token.content);
                    const outer = (pathLike || /^https?:\/\/\S+$/i.test(token.content)) && !['BUTTON', 'A'].includes(current.tagName) ? target(current, token.content, open) : current;
                    add(outer, 'code', token.content);
                    break;
                }
                case 'fence':
                case 'code_block':
                    codeBlock(current, token, open);
                    break;
                default: current.append(document.createTextNode(token.content || ''));
            }
        }
    }
    return (parent, text, open) => {
        try {
            tokens(parent, md.parse(text, {}), open);
        }
        catch {
            parent.textContent = text;
        }
    };
})();
Object.assign(window, { piMarkdown: createMarkdownComponent });

if (document.body.dataset.mode) {
'use strict';
const createCanvasComponent = function piCanvas($) {
    const canvas = $('canvas'), tree = $('tree'), edges = $('edges'), map = $('map');
    const svg = (tag, attrs) => {
        const item = document.createElementNS('http://www.w3.org/2000/svg', tag);
        for (const [key, value] of Object.entries(attrs))
            item.setAttribute(key, String(value));
        return item;
    };
    let x = 0, y = 0, zoom = 1, width = 0, height = 0, auto = true, drag, frame, viewport;
    const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
    function apply() {
        const w = canvas.clientWidth, h = canvas.clientHeight;
        x = clamp(x, Math.min(16, w - width * zoom - 16), Math.max(16, w - width * zoom - 16));
        y = clamp(y, Math.min(20, h - height * zoom - 20), Math.max(20, h - height * zoom - 20));
        tree.style.transform = `translate(${x}px,${y}px) scale(${zoom})`;
        $('scale').textContent = `${Math.round(zoom * 100)}%`;
        $('zoom-out').disabled = zoom <= 0.2;
        $('zoom-in').disabled = zoom >= 1.8;
        if (viewport) {
            const left = Math.max(0, -x / zoom), top = Math.max(0, -y / zoom);
            viewport.setAttribute('x', left);
            viewport.setAttribute('y', top);
            viewport.setAttribute('width', Math.max(0, Math.min(width, (w - x) / zoom) - left));
            viewport.setAttribute('height', Math.max(0, Math.min(height, (h - y) / zoom) - top));
        }
    }
    function fit() {
        auto = true;
        if (!width || !height)
            return;
        zoom = clamp(Math.min((canvas.clientWidth - 92) / width, (canvas.clientHeight - 85) / height), 0.2, 1.08);
        x = Math.max(16, (canvas.clientWidth - 48 - width * zoom) / 2);
        y = Math.max(30, (canvas.clientHeight - height * zoom) / 2);
        apply();
    }
    function scale(factor, cx = canvas.clientWidth / 2, cy = canvas.clientHeight / 2) {
        auto = false;
        const z = clamp(zoom * factor, 0.2, 1.8);
        x = cx - (cx - x) * z / zoom;
        y = cy - (cy - y) * z / zoom;
        zoom = z;
        apply();
    }
    function paint() {
        frame = undefined;
        if (!canvas.clientWidth)
            return;
        width = tree.offsetWidth;
        height = tree.offsetHeight;
        const bounds = tree.getBoundingClientRect(), boxes = new Map();
        for (const card of tree.querySelectorAll('.agent')) {
            const r = card.getBoundingClientRect();
            if (!r.width)
                continue;
            boxes.set(card.dataset.key, { x: (r.left - bounds.left) / zoom, y: (r.top - bounds.top) / zoom,
                w: r.width / zoom, h: r.height / zoom, parent: card.dataset.parent, tone: card.dataset.tone });
        }
        edges.replaceChildren();
        map.replaceChildren();
        map.hidden = boxes.size < 2;
        map.setAttribute('viewBox', `-10 -10 ${width + 20} ${height + 20}`);
        for (const box of boxes.values()) {
            map.append(svg('rect', { x: box.x, y: box.y, width: box.w, height: box.h, rx: 9, 'data-tone': box.tone }));
            const parent = boxes.get(box.parent);
            if (!parent)
                continue;
            const start = parent.x + parent.w, end = box.x, mid = (start + end) / 2;
            const a = parent.y + parent.h / 2, b = box.y + box.h / 2;
            edges.append(svg('path', { d: `M${start} ${a} C${mid} ${a} ${mid} ${b} ${end} ${b}` }));
        }
        viewport = svg('rect', { class: 'viewport' });
        map.append(viewport);
        if (auto)
            fit();
        else
            apply();
    }
    function layout(reset = false) {
        if (reset)
            auto = true;
        if (!canvas.clientWidth)
            return;
        if (reset || document.hidden) {
            paint();
            return;
        }
        if (!frame)
            frame = window.requestAnimationFrame(paint);
    }
    $('zoom-in').onclick = () => scale(1.2);
    $('zoom-out').onclick = () => scale(1 / 1.2);
    $('fit').onclick = fit;
    $('scale').onclick = () => scale(1 / zoom);
    $('panel').onclick = () => {
        const side = $('side');
        side.hidden = !side.hidden;
        $('panel').setAttribute('aria-expanded', String(!side.hidden));
        layout(true);
    };
    function reveal(card) {
        if (!canvas.clientWidth)
            return;
        if (zoom < 0.6 && !auto)
            scale(0.75 / zoom);
        if ($('side').hidden)
            $('panel').click();
        const r = card.getBoundingClientRect(), c = canvas.getBoundingClientRect();
        if (r.left < c.left || r.right > c.right || r.top < c.top || r.bottom > c.bottom) {
            auto = false;
            x += (c.left + c.right - r.left - r.right) / 2;
            y += (c.top + c.bottom - r.top - r.bottom) / 2;
            apply();
        }
    }
    canvas.addEventListener('focusin', event => { if (event.target.matches('.agent'))
        reveal(event.target); });
    canvas.addEventListener('pointerdown', e => {
        if (e.button !== 0 || e.target.closest('button, #map'))
            return;
        canvas.setPointerCapture(e.pointerId);
        drag = { dx: e.clientX - x, dy: e.clientY - y };
        canvas.classList.add('drag');
    });
    canvas.addEventListener('pointermove', e => {
        if (!drag)
            return;
        auto = false;
        x = e.clientX - drag.dx;
        y = e.clientY - drag.dy;
        apply();
    });
    canvas.addEventListener('lostpointercapture', () => { drag = undefined; canvas.classList.remove('drag'); });
    canvas.addEventListener('wheel', e => {
        if (e.ctrlKey || e.metaKey) {
            const c = canvas.getBoundingClientRect();
            scale(Math.exp(-e.deltaY * 0.005), e.clientX - c.left, e.clientY - c.top);
        }
        else {
            if (width * zoom < canvas.clientWidth && height * zoom < canvas.clientHeight)
                return;
            auto = false;
            x -= e.deltaX;
            y -= e.deltaY;
            apply();
        }
        e.preventDefault();
    }, { passive: false });
    map.addEventListener('click', e => {
        const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(map.getScreenCTM().inverse());
        auto = false;
        x = canvas.clientWidth / 2 - point.x * zoom;
        y = canvas.clientHeight / 2 - point.y * zoom;
        apply();
    });
    let observer;
    if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(() => layout());
        observer.observe(canvas);
        observer.observe(tree);
    }
    return { layout, reveal, dispose() { observer?.disconnect(); if (frame)
            window.cancelAnimationFrame(frame); } };
};
Object.assign(window, { piCanvas: createCanvasComponent });

'use strict';
const hasStep = (s) => s.rows.some(row => Object.hasOwn(row, 'step'));
function compareRows(series) {
    const rows = [];
    const steps = series.map(hasStep);
    const sorted = series.map((s, i) => steps[i] ? [...s.rows].sort((a, b) => labNumber(a.step) - labNumber(b.step)) : s.rows);
    const length = Math.max(...sorted.map(r => r.length));
    for (let i = 0; i < length && rows.length < 250; i++) {
        series.forEach((s, j) => {
            const row = sorted[j][i];
            if (!row)
                return;
            const { Run: originalRun, ...fields } = row;
            if (originalRun !== undefined)
                fields['Source run'] = originalRun;
            rows.push({ Run: s.label, ...fields, ...(!steps[j] ? { Row: (s.offset || 0) + i } : {}) });
        });
    }
    return rows.slice(0, 250);
}
function labRows(text, csv) {
    if (!csv) {
        const value = JSON.parse(text);
        const rows = Array.isArray(value) ? value : [value];
        if (rows.some(r => !r || typeof r !== 'object' || Array.isArray(r)))
            throw new Error('Expected JSON records.');
        return rows;
    }
    const lines = [];
    let row = [], field = '', quoted = false, hasQuotes = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (c === '"') {
            hasQuotes = true;
            if (quoted && text[i + 1] === '"') {
                field += '"';
                i++;
            }
            else
                quoted = !quoted;
        }
        else if (!quoted && (c === ',' || c === '\n' || c === '\r')) {
            row.push(field);
            field = '';
            if (c !== ',') {
                if (row.length > 1 || row[0] || hasQuotes)
                    lines.push(row);
                row = [];
                hasQuotes = false;
                if (c === '\r' && text[i + 1] === '\n')
                    i++;
            }
        }
        else
            field += c;
    }
    if (quoted)
        throw new Error('Incomplete CSV field.');
    if (row.length || field || hasQuotes)
        lines.push([...row, field]);
    const headers = (lines.shift() || []).map(h => h.trim());
    if (!headers.length || headers.some(h => !h) || new Set(headers).size !== headers.length)
        throw new Error('Invalid column names.');
    return lines.map(cells => {
        if (cells.length !== headers.length)
            throw new Error('Inconsistent CSV columns.');
        return Object.fromEntries(headers.map((h, i) => [h, cells[i]]));
    });
}
function labNumber(v) {
    if (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) {
        const n = Number(v);
        if (Number.isFinite(n))
            return n;
    }
    return NaN;
}
function labSVG(tag, attrs = {}, text = '') {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs))
        node.setAttribute(k, String(v));
    if (text)
        node.textContent = text;
    return node;
}
function jpegDimensions(bytes) {
    const view = new DataView(bytes.buffer);
    if (view.getUint16(0) !== 0xffd8)
        throw new Error('Invalid JPEG.');
    for (let i = 2; i + 9 < bytes.length;) {
        if (bytes[i++] !== 255)
            break;
        while (bytes[i] === 255)
            i++;
        const type = bytes[i++];
        if ([192, 193, 194].includes(type))
            return [view.getUint16(i + 5), view.getUint16(i + 3)];
        const length = view.getUint16(i);
        if (type === 218 || length < 2)
            break;
        i += length;
    }
    throw new Error('Unsupported JPEG.');
}
async function labFigure(data) {
    if (data.png || data.jpeg) {
        const bytes = Uint8Array.from(atob(data.png || data.jpeg), c => c.charCodeAt(0));
        const header = new DataView(bytes.buffer);
        if (data.png &&
            (bytes.length < 24 || header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a))
            throw new Error('Invalid PNG.');
        const [w, h] = data.jpeg ? jpegDimensions(bytes) : [header.getUint32(16), header.getUint32(20)];
        if (!w || !h || w > 8192 || h > 8192 || w * h > 16000000)
            throw new Error('Invalid or oversized image.');
        const bitmap = await createImageBitmap(new Blob([bytes], { type: data.jpeg ? 'image/jpeg' : 'image/png' }));
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext('2d').drawImage(bitmap, 0, 0);
        bitmap.close();
        return canvas;
    }
    if (!data.text || /<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(data.text))
        throw new Error('Expected a static SVG.');
    const source = new DOMParser().parseFromString(data.text, 'image/svg+xml').documentElement;
    if (source.localName !== 'svg')
        throw new Error('Invalid SVG.');
    const unsupported = () => new Error('Unsupported SVG features. Export a PNG for an accurate preview.');
    const paths = new Map();
    for (const path of source.querySelectorAll('defs path[id]'))
        paths.set(path.getAttribute('id'), path);
    let budget = 2500;
    function copy(node, depth = 0) {
        if (depth > 32 || --budget < 0)
            throw new Error('SVG is too complex.');
        if (node.localName === 'use') {
            const ref = node.getAttribute('href') || node.getAttribute('xlink:href') || '';
            const shape = ref.startsWith('#') && paths.get(ref.slice(1));
            if (!shape)
                throw unsupported();
            const group = labSVG('g');
            const transform = node.getAttribute('transform') || '';
            const x = node.getAttribute('x') || '0', y = node.getAttribute('y') || '0';
            if (!/^[a-z0-9., +()-]*$/i.test(transform) || ![x, y].every(v => Number.isFinite(Number(v))))
                throw unsupported();
            group.setAttribute('transform', `${transform} translate(${Number(x)} ${Number(y)})`);
            group.append(copy(shape, depth + 1));
            return group;
        }
        const target = labSVG(node.localName);
        for (const a of node.attributes) {
            if (a.name === 'clip-path' || a.name === 'mask' || /url\s*\(/i.test(a.value))
                throw unsupported();
            if (/^(viewBox|x|y|x1|x2|y1|y2|cx|cy|r|rx|ry|width|height|points|d|transform|stroke-width|stroke-dasharray|opacity|font-size|text-anchor|fill|stroke)$/.test(a.name) &&
                /^[a-z0-9., +%#()\s-]+$/i.test(a.value) &&
                !/url/i.test(a.value))
                target.setAttribute(a.name, a.value);
        }
        for (const part of (node.getAttribute('style') || '').split(';')) {
            if (!part.trim())
                continue;
            const [key, value] = part.split(':').map(v => v.trim());
            if (!/^(?:stroke|fill|stroke-width|stroke-linecap|stroke-linejoin|stroke-dasharray|opacity|fill-opacity|stroke-opacity|font-size|font-weight|text-anchor)$/.test(key) ||
                !value ||
                !/^[a-z0-9., +%#()-]+$/i.test(value) ||
                /url/i.test(value))
                throw unsupported();
            target.setAttribute(key, value);
        }
        if (node.localName === 'text')
            target.textContent = node.textContent;
        else
            for (const child of node.children) {
                if (/^(defs|metadata|desc|title)$/.test(child.localName))
                    continue;
                if (!/^(g|path|circle|ellipse|rect|line|polyline|polygon|text|use)$/.test(child.localName))
                    throw unsupported();
                target.append(copy(child, depth + 1));
            }
        return target;
    }
    return copy(source);
}
function createExperiments({ $, ask }) {
    const modal = $('lab'), plot = $('lab-chart'), legend = $('lab-legend'), note = $('lab-note');
    const metric = $('lab-metric'), style = $('lab-style'), range = $('lab-zoom');
    const colors = ['#255d9a', '#148069', '#aa5e17', '#7b50a4', '#ae4568', '#338198', '#6b7234', '#595770'];
    const disabled = new Set(), cache = new Map();
    let tab = 'charts', session, stamp = '', generation = 0, zoom = 1, agent = '', selected = '', field = '', format = 'line';
    let sources = [], series = [], usage = [];
    function el(tag, text = '') {
        const node = document.createElement(tag);
        node.textContent = text;
        return node;
    }
    function category(item) {
        if (['Metrics', 'Plotly'].includes(item?.type))
            return 'charts';
        if (item?.type === 'Table')
            return 'tables';
        if (!['Write snapshot', 'Figure', 'Table'].includes(item?.type))
            return '';
        if (/\.(csv|json)$/i.test(item.name))
            return 'tables';
        return /\.svg$/i.test(item.name) || item.type === 'Figure' ? 'figures' : '';
    }
    function options(box, entries, preferred) {
        const current = entries.some(([v]) => v === preferred) ? preferred : entries[0]?.[0] || '';
        box.replaceChildren(...entries.map(([value, title]) => {
            const o = document.createElement('option');
            o.value = value;
            o.textContent = title;
            o.selected = value === current;
            return o;
        }));
        return current;
    }
    let comparison = new Set();
    function compare(keys) {
        comparison = new Set(keys);
        if (selected === 'compare' && !modal.hidden)
            refresh();
    }
    function relevantSources() {
        return sources.filter(s => (!agent || s.owner === agent) && (selected === 'compare' ? comparison.has(s.key) : s.key === selected));
    }
    let unavailable = 0;
    function describe(message) {
        const total = (key) => series.reduce((n, s) => n + (s[key] || 0), 0);
        const count = (n, noun, verb) => n && `${n} ${noun}${n === 1 ? '' : 's'} ${verb}`;
        const warnings = [
            series.some(s => s.clipped) && 'partial preview',
            count(total('ignored'), 'metric line', 'ignored'),
            count(total('omitted'), 'field', 'skipped'),
            count(total('conflicts'), 'value', 'replaced'),
            unavailable && `${unavailable} datasets not shown · filter by file or agent (limit 8)`,
        ];
        note.textContent = [message, ...warnings].filter(Boolean).join(' · ');
    }
    function table(data) {
        const grid = el('table'), head = el('tr');
        const columns = [...new Set(data.rows.flatMap(row => Object.keys(row)))].slice(0, 32);
        for (const key of columns)
            head.append(el('th', key));
        grid.append(head);
        for (const row of data.rows.slice(0, 250)) {
            const tr = el('tr');
            for (const key of columns) {
                const value = Object.hasOwn(row, key) ? row[key] : null;
                const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
                tr.append(el('td', value == null ? '—' : text));
            }
            grid.append(tr);
        }
        plot.append(grid);
        const total = series.reduce((n, s) => n + s.rows.length, 0);
        describe(`Showing ${Math.min(250, data.rows.length)} of ${total} loaded rows · up to 32 columns`);
    }
    function chart() {
        plot.replaceChildren();
        legend.replaceChildren();
        const isUsage = selected === 'usage';
        const keys = new Set();
        for (const s of series)
            for (const row of s.rows)
                for (const [k, v] of Object.entries(row)) {
                    if (k !== 'step' && Number.isFinite(labNumber(v)) && keys.size < 64)
                        keys.add(k);
                }
        field = options(metric, [...keys].map(k => [k, k]), field);
        const all = series
            .map((s, i) => {
            const explicit = hasStep(s);
            let segment = 0;
            const points = s.rows
                .map((row, j) => {
                const x = isUsage ? i + 1 : explicit ? labNumber(row.step) : (s.offset || 0) + j;
                const y = labNumber(row[field]);
                if (!Number.isFinite(x) || !Number.isFinite(y))
                    segment++;
                return { x, y, segment };
            })
                .filter(p => Number.isFinite(p.x) && Number.isFinite(p.y))
                .sort((a, b) => a.x - b.x);
            return { ...s, explicit, points, color: colors[i % colors.length] };
        })
            .filter(s => s.points.length);
        for (const s of all) {
            const b = el('button', `${s.label} · ${s.points.at(-1).y}`);
            b.setAttribute('aria-pressed', String(!disabled.has(s.key)));
            const swatch = labSVG('svg', { width: 14, height: 14 });
            swatch.append(labSVG('circle', { cx: 7, cy: 7, r: 5, fill: s.color }));
            b.prepend(swatch);
            b.onclick = () => {
                if (disabled.has(s.key))
                    disabled.delete(s.key);
                else
                    disabled.add(s.key);
                chart();
            };
            legend.append(b);
        }
        const shown = all.filter(s => !disabled.has(s.key));
        if (new Set(shown.map(s => s.explicit)).size > 1) {
            describe('Cannot overlay Step and Row. Hide a series or add a step column.');
            return;
        }
        const xs = shown.flatMap(s => s.points.map(p => p.x));
        if (!xs.length) {
            describe(all.length ? 'Select a series below.' : 'No numeric data yet.');
            return;
        }
        const bars = format === 'bars' || isUsage;
        const maxX = Math.max(...xs), minX = maxX - (maxX - Math.min(...xs)) / zoom;
        const visible = shown.map(s => ({ ...s, points: s.points.filter(p => p.x >= minX) }));
        const ys = visible.flatMap(s => s.points.map(p => p.y));
        if (bars)
            ys.push(0);
        const low = Math.min(...ys), high = Math.max(...ys);
        const pad = (high - low || Math.abs(low) || 1) * 0.08;
        const bottom = low - pad, top = high + pad;
        const X = x => (maxX === minX ? 472 : 100 + (744 * (x - minX)) / (maxX - minX));
        const Y = y => 308 - (280 * (y - bottom)) / (top - bottom);
        const svg = labSVG('svg', { viewBox: '0 0 920 356', role: 'img', 'aria-label': field });
        const number = (n) => String(Number(n.toPrecision(4)));
        for (let i = 0; i <= 4; i++) {
            const y = bottom + ((top - bottom) * i) / 4;
            svg.append(labSVG('line', { x1: 80, x2: 880, y1: Y(y), y2: Y(y), stroke: '#e8e8e6' }), labSVG('text', { x: 72, y: Y(y) + 5, 'text-anchor': 'end' }, number(y)));
        }
        const ticks = [...new Set(visible.flatMap(s => s.points.map(p => p.x)))].sort((a, b) => a - b);
        const labels = ticks.length <= 8
            ? ticks
            : Array.from({ length: 6 }, (_, i) => ticks[Math.round((i * (ticks.length - 1)) / 5)]);
        for (const x of labels)
            svg.append(labSVG('text', { x: X(x), y: 333, 'text-anchor': 'middle' }, number(x)));
        const axis = shown[0].explicit ? 'Step' : 'Row (zero-based)';
        svg.append(labSVG('text', { x: 470, y: 353, 'text-anchor': 'middle' }, isUsage ? 'Agent' : axis));
        for (const [i, s] of visible.entries()) {
            if (!bars && format === 'line') {
                let start = 0;
                for (let j = 1; j <= s.points.length; j++) {
                    if (j < s.points.length && s.points[j].segment === s.points[j - 1].segment)
                        continue;
                    if (j - start > 1)
                        svg.append(labSVG('polyline', {
                            points: s.points
                                .slice(start, j)
                                .map(p => `${X(p.x)},${Y(p.y)}`)
                                .join(' '),
                            fill: 'none',
                            stroke: s.color,
                            'stroke-width': 2.4,
                        }));
                    start = j;
                }
            }
            const group = isUsage ? 1 : visible.length, width = Math.min(32, 640 / ticks.length) / group;
            for (const p of s.points) {
                const mark = bars
                    ? labSVG('rect', {
                        x: X(p.x) + (isUsage ? -0.5 : i - group / 2) * width,
                        y: Math.min(Y(p.y), Y(0)),
                        width,
                        height: Math.max(1, Math.abs(Y(p.y) - Y(0))),
                        fill: s.color,
                    })
                    : labSVG('circle', { cx: X(p.x), cy: Y(p.y), r: s.points.length > 120 ? 2.3 : 4, fill: s.color });
                const title = `${s.label} · ${p.x} · ${field}: ${p.y}`;
                mark.append(labSVG('title', {}, title));
                mark.onpointerenter = () => {
                    describe(title);
                };
                svg.append(mark);
            }
        }
        plot.append(svg);
        const help = isUsage
            ? 'Latest token counts'
            : `Latest ${number(100 / zoom)}% of the x-axis · hover for values`;
        const absent = series.length - all.length;
        describe(absent ? `${help} · ${absent} datasets without valid ${field} points` : help);
    }
    async function load() {
        const seq = ++generation;
        const charts = tab === 'charts';
        metric.hidden = !charts || selected === 'usage';
        range.hidden = metric.hidden;
        style.hidden = tab === 'figures' || selected === 'usage';
        unavailable = 0;
        if (selected === 'usage') {
            series = usage.filter(s => !agent || s.key === agent).slice(0, 32);
            chart();
            return;
        }
        const targets = relevantSources();
        if (!targets.length) {
            legend.replaceChildren();
            plot.replaceChildren();
            note.textContent = 'Artifact no longer available.';
            return;
        }
        if (!plot.childElementCount)
            note.textContent = 'Loading…';
        if (tab === 'figures') {
            const target = targets[0];
            try {
                const data = await ask('artifact', { key: target.owner, file: target.key });
                if (seq !== generation)
                    return;
                if (data.clipped)
                    throw new Error('Incomplete figure.');
                const image = await labFigure(data);
                if (seq === generation) {
                    plot.replaceChildren(image);
                    note.textContent = target.label;
                }
            }
            catch (e) {
                if (seq === generation)
                    note.textContent = e.message;
            }
            return;
        }
        const results = await Promise.allSettled(targets.slice(0, 8).map(async (s) => {
            const id = JSON.stringify([s.key, s.revision, s.label]);
            if (cache.has(id))
                return cache.get(id);
            const data = await ask('artifact', { key: s.owner, file: s.key });
            let rows;
            try {
                rows = labRows(data.text, /\.csv$/i.test(s.name));
            }
            catch {
                throw new Error(data.clipped
                    ? 'Incomplete snapshot. Open the full dataset instead.'
                    : 'Expected CSV with headers or JSON records.');
            }
            const entry = {
                key: s.key,
                label: s.label,
                rows: rows.slice(-512),
                offset: (data.rowOffset || 0) + Math.max(0, rows.length - 512),
                clipped: data.clipped || rows.length > 512,
                ignored: s.ignored,
                omitted: s.omitted,
                conflicts: s.conflicts,
            };
            if (seq === generation) {
                cache.set(id, entry);
                if (cache.size > 24)
                    cache.delete(cache.keys().next().value);
            }
            return entry;
        }));
        if (seq !== generation)
            return;
        series = results.flatMap(r => (r.status === 'fulfilled' ? [r.value] : []));
        legend.replaceChildren();
        plot.replaceChildren();
        unavailable = targets.length - series.length;
        if (!series.length) {
            note.textContent =
                results.find(r => r.status === 'rejected')?.reason?.message || 'Unable to read data.';
            return;
        }
        if (charts)
            chart();
        else if (selected === 'compare') {
            table({
                key: 'compare',
                label: 'Compare',
                rows: compareRows(series),
                clipped: series.some(s => s.clipped),
            });
        }
        else
            table(series[0]);
    }
    function close() {
        generation++;
        modal.hidden = true;
        stamp = '';
        selected = '';
        series = [];
        plot.replaceChildren();
        legend.replaceChildren();
        note.textContent = '';
    }
    function open(name, filter, key) {
        close();
        tab = name;
        agent = filter;
        selected = key;
        zoom = 1;
        disabled.clear();
        format = name === 'tables' ? 'table' : 'line';
        for (const option of style.options)
            option.selected = option.value === format;
        range.selectedIndex = 0;
        modal.hidden = false;
        refresh();
    }
    function reset() {
        close();
        stamp = '';
        cache.clear();
        sources = [];
        usage = [];
        field = '';
        agent = '';
    }
    function update(state) {
        if (state.id !== session) {
            reset();
            session = state.id;
        }
        const nodes = [...state.nodes, ...(state.contributions || [])];
        const label = n => n.invocation
            ? n.title
            : [n.title, n.id, n.index == null ? '' : `#${n.index}`].filter(Boolean).join(' · ');
        sources = nodes.flatMap(n => (n.artifacts || [])
            .filter(category)
            .map(f => ({ ...f, owner: n.key, label: `${label(n)} · ${f.name}`, group: category(f) })));
        usage = nodes
            .map((n, i) => ({
            key: n.key,
            label: `${i + 1}. ${label(n)}`,
            rows: [{ tokens: n.tokens }],
            clipped: false,
        }))
            .filter(s => Object.values(s.rows[0]).some(Number.isFinite));
        if (!modal.hidden)
            refresh();
    }
    function refresh() {
        const relevant = relevantSources();
        const next = JSON.stringify(selected === 'usage' ? usage : relevant);
        if (next === stamp)
            return;
        stamp = next;
        void load();
    }
    metric.onchange = () => {
        field = metric.value;
        chart();
    };
    style.onchange = () => {
        format = style.value;
        tab = format === 'table' ? 'tables' : 'charts';
        void load();
    };
    range.onchange = () => {
        zoom = Number(range.value);
        chart();
    };
    return { update, reset, open, category, close, compare };
}
Object.assign(window, { piExperiments: createExperiments });

'use strict';
function codeLink(destination, alias) {
    if (alias !== null && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,159}$/.test(alias))
        return '';
    const parts = destination.path.split('/');
    if (parts.shift() !== '' || !parts.length || parts.some(p => !p || p === '.' || p === '..' || /[\p{Cc}\p{Cf}\\]/u.test(p)))
        return '';
    const authority = alias === null ? 'file' : `vscode-remote/ssh-remote+${alias}`;
    const path = parts.map(encodeURIComponent).join('/');
    return `vscode://${authority}/${path}${destination.kind === 'workspace' ? '/' : ''}`;
}
function editorDialog($) {
    const dialog = $('editor-dialog');
    const mode = $('editor-mode');
    const alias = $('editor-alias');
    const link = $('editor-open');
    const note = $('editor-note');
    let destination;
    const storageKey = (host) => `pioneer.editor.${host}`;
    function update() {
        if (!destination)
            return;
        const ssh = mode.value === 'ssh';
        $('editor-ssh').hidden = !ssh;
        const href = codeLink(destination, ssh ? alias.value.trim() : null);
        if (href)
            link.setAttribute('href', href);
        else
            link.removeAttribute('href');
        const messages = [];
        if (ssh)
            messages.push('Use the SSH alias configured on this computer. Requires VS Code Remote SSH.');
        if (destination.kind === 'copy')
            messages.push('Temporary read-only preview. Save As to keep a copy.');
        if (destination.clipped)
            messages.push('This preview is partial.');
        note.textContent = messages.join(' ');
    }
    mode.onchange = update;
    alias.oninput = update;
    link.onclick = event => {
        if (!destination || !link.hasAttribute('href')) {
            event.preventDefault();
            return;
        }
        try {
            sessionStorage.setItem(storageKey(destination.host), mode.value === 'ssh' ? alias.value.trim() : '');
        }
        catch { }
    };
    $('editor-cancel').onclick = () => dialog.close();
    $('editor-copy').onclick = async () => {
        if (!destination)
            return;
        try {
            await navigator.clipboard.writeText(destination.path);
            note.textContent = 'Path copied.';
        }
        catch {
            note.textContent = 'Select the path and copy it manually.';
        }
    };
    function close() {
        if (dialog.open)
            dialog.close();
        destination = undefined;
        link.removeAttribute('href');
        $('editor-path').textContent = '';
    }
    function show(value) {
        destination = value;
        let saved = null;
        try {
            saved = sessionStorage.getItem(storageKey(value.host));
        }
        catch { }
        const remote = saved === null ? value.remote : Boolean(saved);
        mode.value = remote ? 'ssh' : 'local';
        alias.value = saved || '';
        $('editor-host').textContent = `Pi host: ${value.host}`;
        $('editor-title').textContent = value.kind === 'workspace' ? 'Open workspace' : 'Open in VS Code';
        $('editor-path').textContent = value.path;
        update();
        dialog.showModal();
        if (remote && !saved)
            alias.focus();
    }
    return { show, close };
}
function downloadPreview(name, data) {
    const bytes = data.png || data.jpeg;
    const suffix = data.png ? 'png' : 'jpg';
    const blob = bytes ? new Blob([Uint8Array.from(atob(bytes), c => c.charCodeAt(0))], { type: 'application/octet-stream' }) :
        new Blob([data.text ?? ''], { type: 'text/plain;charset=utf-8' });
    const anchor = document.createElement('a');
    anchor.href = URL.createObjectURL(blob);
    const base = name.split('/').pop()?.replace(/[^\p{L}\d_.-]+/gu, '-').slice(0, 100) || 'preview';
    anchor.download = `${base}.preview.${bytes ? suffix : 'txt'}`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}
function createExplorer({ $, el, ask }) {
    const dialog = editorDialog($);
    const files = $('files');
    const notice = $('artifact-status');
    const workspace = $('editor-folder');
    const groups = new Map();
    const collapsed = new Set();
    let session, editor = false, request = 0;
    function reset() {
        request++;
        dialog.close();
        collapsed.clear();
        groups.clear();
        notice.textContent = '';
    }
    const connect = $('editor-connect');
    connect.onclick = () => {
        if (connect.hidden || document.body.dataset.mode !== 'workspace')
            return;
        notice.textContent = 'Approve the connection in your Pi terminal.';
        window.parent.postMessage({ connectArtifacts: true, id: session }, location.origin);
    };
    function update(id, enabled, canConnect) {
        if (id !== session || editor !== enabled)
            reset();
        session = id;
        editor = enabled;
        workspace.hidden = !enabled;
        connect.hidden = enabled || !canConnect || document.body.dataset.mode !== 'workspace';
    }
    async function open(kind, item) {
        const ticket = ++request;
        notice.textContent = '';
        const ref = item && { key: item.owner, file: item.key, revision: item.revision };
        try {
            if (kind === 'download' && item) {
                const data = await ask('artifact', ref);
                if (ticket === request)
                    downloadPreview(item.name, data);
                return;
            }
            if (!editor)
                return;
            const target = await ask('editor', { sessionId: session, kind, ...ref });
            if (ticket === request)
                dialog.show(target);
        }
        catch (error) {
            if (ticket === request)
                notice.textContent = error.message;
        }
    }
    workspace.onclick = () => open('workspace');
    function actions(row, item) {
        if (!item.owner)
            return;
        const bar = el('div', 'file-actions');
        const add = (name, kind) => {
            const button = el('button', '', name);
            button.onclick = () => open(kind, item);
            bar.append(button);
        };
        if (editor)
            add(item.onDisk ? 'Open in VS Code' : 'Open copy in VS Code', item.onDisk ? 'file' : 'copy');
        add('Download preview', 'download');
        row.querySelector('.file-actions')?.remove();
        row.insertBefore(bar, row.children[1] || null);
    }
    function folder(id, label, filtering) {
        let box = groups.get(id);
        if (!box) {
            box = el('div', 'artifact-folder');
            const toggle = el('button', 'folder-row');
            const children = el('div', 'folder-children');
            children.setAttribute('role', 'group');
            toggle.append(el('span', 'ell', label), el('small'));
            toggle.onclick = () => {
                children.hidden = !children.hidden;
                if (children.hidden)
                    collapsed.add(id);
                else
                    collapsed.delete(id);
                toggle.setAttribute('aria-expanded', String(!children.hidden));
            };
            box.append(toggle, children);
            groups.set(id, box);
        }
        const toggle = box.firstElementChild;
        const children = box.lastElementChild;
        children.hidden = !filtering && collapsed.has(id);
        toggle.firstElementChild.textContent = label;
        toggle.lastElementChild.textContent = '0';
        toggle.setAttribute('aria-expanded', String(!children.hidden));
        return box;
    }
    const openItem = (item) => item.owner && editor ? open(item.onDisk ? 'file' : 'copy', item) : Promise.resolve();
    function organize(rows, filtering) {
        const used = new Set();
        const positions = new Map();
        const place = (parent, node) => {
            const index = positions.get(parent) ?? 0;
            if (parent.children[index] !== node)
                parent.insertBefore(node, parent.children[index] || null);
            positions.set(parent, index + 1);
        };
        for (const { item, row } of rows) {
            const parts = item.name.split('/').filter(Boolean);
            const leaf = parts.pop() || item.name;
            let parent = files;
            if (item.owner) {
                const path = [item.owner];
                const labels = [item.title || 'Main', ...parts.slice(-8)];
                for (const [i, label] of labels.entries()) {
                    if (i)
                        path.push(label);
                    const id = JSON.stringify(path);
                    if (!used.has(id)) {
                        place(parent, folder(id, label, filtering));
                        used.add(id);
                    }
                    const group = groups.get(id);
                    const badge = group.firstElementChild.lastElementChild;
                    badge.textContent = String(Number(badge.textContent) + 1);
                    parent = group.lastElementChild;
                }
            }
            row.firstElementChild.firstElementChild.textContent = leaf;
            row.title = item.name;
            if (!item.owner) {
                const id = JSON.stringify(['main']);
                if (!used.has(id)) {
                    place(parent, folder(id, 'Main', filtering));
                    used.add(id);
                }
                parent = groups.get(id).lastElementChild;
                const badge = groups.get(id).firstElementChild.lastElementChild;
                badge.textContent = String(Number(badge.textContent) + 1);
            }
            place(parent, row);
        }
        for (const [id, box] of groups)
            if (!used.has(id)) {
                box.remove();
                groups.delete(id);
            }
    }
    return { actions, organize, open: openItem, update, reset };
}
const instances = [];
Object.assign(window, { piExplorer: {
        create(options) { const api = createExplorer(options); instances.push(api); return api; },
        open: (item) => instances.length ? instances[instances.length - 1].open(item) : Promise.resolve()
    } });

'use strict';
function createLibraryComponent({ $, el, ask, lab }) {
    const files = $('files'), calls = $('calls'), search = $('artifact-search'), viewer = $('lab');
    const mounted = new Map();
    const explorer = window.piExplorer.create({ $, el, ask });
    const openArtifact = (item) => window.piExplorer.open(item);
    let editor = false;
    let session, agent = '', entries = [], stamp = '', tokens = false, filtered = 0;
    function reset() {
        explorer.reset();
        mounted.clear();
        stamp = '';
        agent = '';
        entries = [];
        search.value = '';
        files.replaceChildren();
        calls.replaceChildren();
    }
    function report(target, text) {
        const lines = text.split('\n');
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            if (line.includes('|') && /^\s*\|?\s*:?-{2,}:?\s*\|/.test(lines[i + 1] || '')) {
                const grid = el('table');
                const append = (row, tag) => {
                    const tr = el('tr');
                    for (const cell of row
                        .trim()
                        .replace(/^\||\|$/g, '')
                        .split('|')
                        .slice(0, 32))
                        tr.append(el(tag, '', cell.trim()));
                    grid.append(tr);
                };
                append(line, 'th');
                i++;
                while (lines[i + 1]?.includes('|'))
                    append(lines[++i], 'td');
                target.append(grid);
            }
            else if (/^#{1,6} /.test(line))
                target.append(el('h3', '', line.replace(/^#+ /, '')));
            else
                target.append(document.createTextNode(`${line}\n`));
        }
    }
    function disclosure(item) {
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'file-open';
        open.textContent = 'Open in VS Code';
        open.hidden = !editor;
        open.setAttribute('aria-label', `Open ${item.name.split('/').pop()} in VS Code`);
        open.onclick = () => openArtifact(item);
        const row = document.createElement('details');
        const summary = el('summary'), body = el('pre');
        row.className = item.type === 'Command' ? 'call' : 'file-entry';
        row.dataset.key = item.key;
        summary.append(open);
        row.append(summary, body);
        let seq = 0, loaded = '';
        const group = item.group || lab.category(item);
        async function read() {
            if (!row.open || group || loaded === row.dataset.rev)
                return;
            loaded = row.dataset.rev;
            const ticket = ++seq;
            if (!body.textContent)
                body.textContent = 'Loading…';
            try {
                const data = await ask('artifact', { key: item.owner, file: item.key });
                if (ticket !== seq || mounted.get(item.key) !== row)
                    return;
                const follow = body.scrollTop + body.clientHeight >= body.scrollHeight - 20;
                const scroll = body.scrollTop;
                body.replaceChildren();
                if (item.type === 'Report' || /\.(md|markdown)$/i.test(item.name) || item.type === 'Final output') {
                    report(body, data.text);
                }
                else if (item.type === 'Diff') {
                    for (const line of data.text.split('\n')) {
                        const span = el('span', 'diff-line', `${line}\n`);
                        if (/^\s*\+/.test(line))
                            span.classList.add('addition');
                        if (/^\s*-/.test(line))
                            span.classList.add('deletion');
                        body.append(span);
                    }
                }
                else
                    body.textContent = data.text || 'Empty output.';
                if (data.clipped)
                    body.append(el('small', '', '\nPartial preview'));
                body.scrollTop = follow && (ticket > 1 || item.type === 'Command') ? body.scrollHeight : scroll;
            }
            catch (e) {
                if (ticket === seq) {
                    body.textContent = e.message;
                    loaded = '';
                }
            }
        }
        row.ontoggle = () => {
            if (mounted.get(item.key) !== row)
                return;
            if (!row.open) {
                seq++;
                loaded = '';
                body.replaceChildren();
                if (viewer.parentElement === row)
                    lab.close();
            }
            else if (group) {
                const previous = viewer.parentElement;
                if (previous?.tagName === 'DETAILS' && previous !== row)
                    previous.open = false;
                row.append(viewer);
                body.hidden = true;
                lab.open(group, agent, item.key);
            }
            else
                void read();
        };
        Object.assign(row, { refresh: read });
        return row;
    }
    function identity(item) {
        return item.owner ? JSON.stringify([item.owner, item.name]) : '';
    }
    function elapsed(at, ended, status) {
        const until = ended || (status === 'running' ? Date.now() : 0);
        if (!at || until < at)
            return '';
        const seconds = Math.floor((until - at) / 1000);
        return seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`;
    }
    function draw() {
        const opened = new Set();
        for (const row of mounted.values())
            if (row.open && row.dataset.source)
                opened.add(row.dataset.source);
        const query = (search.value || '').trim().toLowerCase();
        const visible = entries.filter(item => (!agent || agent === item.owner) &&
            (item.type === 'Command' ||
                !query ||
                [item.name, item.title, item.owner ? '' : item.type].some(v => v?.toLowerCase().includes(query))));
        const datasets = visible.filter(item => ['tables', 'charts'].includes(lab.category(item)));
        lab.compare(datasets.map(item => item.key));
        if (datasets.length > 1)
            visible.unshift({
                key: 'compare',
                name: 'Compare datasets',
                group: 'charts',
                type: `${datasets.length} datasets`,
            });
        if (!agent && tokens && (!query || 'tokens by agent'.includes(query)))
            visible.unshift({ key: 'usage', name: 'Tokens by agent', group: 'charts', type: 'Chart' });
        const tree = [];
        const keep = new Set(), positions = new Map([
            [calls, 0],
            [files, 0],
        ]);
        for (const item of visible) {
            const code = item.type === 'Command';
            const parent = code ? calls : files;
            const row = mounted.get(item.key) || disclosure(item);
            mounted.set(item.key, row);
            if (item.onDisk && opened.has(row.dataset.source = identity(item)))
                row.open = true;
            const open = row.querySelector('.file-open');
            if (open) {
                open.hidden = !editor || !item.owner || code || !!item.group;
                open.textContent = item.onDisk ? 'Open in VS Code' : 'Open copy in VS Code';
            }
            keep.add(item.key);
            const rev = JSON.stringify([
                item.revision, editor, item.onDisk,
                item.status,
                item.title,
                item.name,
                item.type,
                item.pid,
                item.exitCode,
                item.ended,
            ]);
            if (row.dataset.rev !== rev) {
                row.dataset.rev = rev;
                const time = item.at ? new Date(item.at).toLocaleTimeString() : '';
                const label = [
                    code && !agent && item.title,
                    item.tool,
                    item.taskId,
                    item.status || item.type,
                    item.pid && `PID ${item.pid}`,
                    Number.isInteger(item.exitCode) ? `exit ${item.exitCode}` : '',
                    time,
                ]
                    .filter(Boolean)
                    .join(' · ');
                const title = row.firstElementChild;
                title.replaceChildren(el('strong', '', code ? item.name : item.name.split('/').pop()), el('small', '', label));
                if (code)
                    title.lastElementChild.append(el('span', 'run-time'));
                else {
                    title.append(open);
                    explorer.actions(row, item);
                }
                if (row.open)
                    void row.refresh();
            }
            if (code) {
                const clock = row.querySelector('.run-time');
                const duration = elapsed(item.at, item.ended, item.status);
                if (clock)
                    clock.textContent = duration ? ` · ${duration}` : '';
            }
            const i = positions.get(parent);
            if (!code)
                tree.push({ item, row });
            else if (parent.children[i] !== row)
                parent.insertBefore(row, parent.children[i] || null);
            positions.set(parent, i + 1);
        }
        explorer.organize(tree, Boolean(query));
        for (const [key, row] of mounted)
            if (!keep.has(key)) {
                if (viewer.parentElement === row)
                    lab.close();
                row.remove();
                mounted.delete(key);
            }
        for (const [parent, count] of positions) {
            parent.querySelector('.no-results')?.remove();
            parent.querySelector('.filtered-count')?.remove();
            if (!count)
                parent.append(el('small', 'no-results', parent === calls ? 'No recorded tool calls.' : 'No matching artifacts.'));
            if (parent === files && !agent && filtered)
                parent.append(el('small', 'filtered-count', `Workspace scan: ${filtered} file or directory names excluded by filter.`));
        }
    }
    function update(state) {
        if (session !== state.id) {
            reset();
            session = state.id;
        }
        const nodes = [state.main, ...state.nodes, ...(state.contributions || [])].filter(Boolean);
        const next = nodes.flatMap(n => (n.artifacts || []).map(f => ({
            ...f, owner: n.key, title: n.title, order: f.at || f.ended || n.ended || n.started || 0,
        })));
        tokens = state.nodes.some(n => Number.isFinite(n.tokens));
        filtered = state.filteredOutputs || 0;
        editor = Boolean(state.editor);
        explorer.update(state.id, editor, Boolean(state.canConnect));
        const signature = JSON.stringify([next, tokens, filtered, editor]);
        if (stamp === signature) {
            for (const item of entries) {
                if (item.status !== 'running')
                    continue;
                const clock = mounted.get(item.key)?.querySelector('.run-time');
                if (clock && item.at)
                    clock.textContent = ` · ${elapsed(item.at, item.ended, item.status)}`;
            }
            return;
        }
        stamp = signature;
        entries = next.sort((a, b) => a.order - b.order);
        draw();
    }
    search.oninput = draw;
    function focus(key) {
        const next = key === 'main' ? '' : key;
        if (next === agent)
            return;
        agent = next;
        search.value = '';
        for (const row of mounted.values())
            row.open = false;
        lab.close();
        draw();
    }
    return { update, focus, reset };
}
Object.assign(window, { piLibrary: createLibraryComponent });

'use strict';
function createGraphComponent(embedded) {
    const root = embedded?.root || document;
    const $ = ((id) => root.getElementById(id));
    const mode = embedded ? 'editor' : document.body.dataset.mode;
    const lifetime = embedded ? new AbortController() : undefined;
    const shared = !!embedded || mode === 'workspace';
    let live;
    let queued = [];
    let resync = false;
    const inputs = new Map();
    let seq = 0, api, token;
    const web = ['browser', 'monitor', 'review'].includes(mode);
    const storageKey = `pioneer:${document.body.dataset.instance}`;
    function remember(value) {
        token = value;
        try {
            if (value)
                sessionStorage.setItem(storageKey, value);
            else
                sessionStorage.removeItem(storageKey);
        }
        catch { }
    }
    function lock(message = '') {
        remember('');
        document.body.classList.add('locked');
        $('access').hidden = false;
        $('logout').hidden = true;
        $('login-error').textContent = message;
        for (const modal of document.querySelectorAll('dialog[open]'))
            modal.close();
        $('key').value = '';
        $('key').focus();
    }
    function authRequest(path, secret) {
        return fetch(path, { method: 'POST', headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
            credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10000), body: '{}' });
    }
    async function login(secret) {
        if (!secret || $('connect').disabled)
            return;
        $('connect').disabled = true;
        $('key').value = '';
        try {
            const response = await authRequest('/login', secret);
            if (!response.ok)
                return lock('Invalid key. Use the key from the current Pi terminal.');
            const { ticket } = await response.json();
            if (!ticket)
                return lock('No session received.');
            remember(ticket);
            await refresh();
        }
        catch {
            lock('Cannot reach Pioneer. Check your SSH tunnel.');
        }
        finally {
            $('connect').disabled = false;
        }
    }
    if (!embedded && (mode === 'editor' || mode === 'monitor-editor' || mode === 'workspace')) {
        api = mode === 'workspace' ? { postMessage: message => window.parent.postMessage({ board: message }, location.origin) } : globalThis.acquireVsCodeApi();
        window.addEventListener('message', ({ data, origin, source }) => {
            if (mode === 'workspace' && (origin !== location.origin || source !== window.parent))
                return;
            if (mode === 'workspace' && data?.fleetEvent) {
                onSessionEvent(data.fleetEvent);
                return;
            }
            const call = inputs.get(data.seq);
            if (!call)
                return;
            inputs.delete(data.seq);
            clearTimeout(call.timer);
            if (data.error)
                call.reject(new Error(data.error));
            else
                call.resolve(data.data);
        });
    }
    const monitor = mode === 'monitor' || mode === 'monitor-editor';
    let session = '', sessionStamp = '';
    if (mode === 'review' || monitor) {
        $('stop').hidden = true;
        $('draft').closest('.compose-row').hidden = true;
        $('compose').querySelector('label').hidden = true;
    }
    if (monitor) {
        $('monitor').hidden = false;
        $('sessions').onchange = () => {
            session = $('sessions').value;
            selected = 'main';
            inspection++;
            library.reset();
            lab.reset();
            void refresh();
        };
    }
    async function ask(action, params = {}) {
        const message = { action, ...params };
        if (embedded) {
            if (lifetime.signal.aborted || !embedded.visible())
                throw new Error('Fleet is not visible.');
            const result = await embedded.request(message);
            if (lifetime.signal.aborted)
                throw new Error('Session changed.');
            return result;
        }
        if (monitor)
            message.session = session;
        if (mode === 'demo')
            return window.demoRequest(message);
        if (api)
            return new Promise((resolve, reject) => {
                const id = ++seq;
                const timer = setTimeout(() => { inputs.delete(id); reject(new Error('No response. Check Pi before retrying.')); }, 50000);
                inputs.set(id, { resolve, reject, timer });
                api.postMessage({ ...message, seq: id });
            });
        if (!token)
            throw new Error('Sign in to Pioneer.');
        const currentToken = token;
        const response = await fetch('/graph', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(message), signal: AbortSignal.timeout(50000), credentials: 'omit', redirect: 'error' });
        if (currentToken !== token)
            throw new Error('Session changed.');
        if (response.status === 401) {
            lock('Session expired. Enter the key from your Pi terminal.');
            throw new Error('Sign in again.');
        }
        const result = await response.json();
        if (!response.ok)
            throw new Error(result.error || 'Request unavailable for this view.');
        return result.data;
    }
    const el = (tag, cls, text) => {
        const node = document.createElement(tag);
        if (cls)
            node.className = cls;
        if (text !== undefined)
            node.textContent = String(text);
        return node;
    };
    const amount = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
    const num = n => Number.isFinite(n) ? amount.format(n) : '—';
    const time = ms => {
        const s = Math.floor(Math.max(0, ms) / 1000);
        return s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor(s / 60) % 60}m` : `${Math.floor(s / 60)}m ${s % 60}s`;
    };
    const elapsed = n => n.started && (n.ended || n.active) ? time((n.ended || Date.now()) - n.started) : '—';
    const needs = n => n.attention || n.waiting || ['failed', 'paused', 'partial', 'rejected', 'unknown'].includes(n.status);
    function status(n) {
        if (n.stopRequested && n.active)
            return 'Stopping';
        return n.attention && n.active ? 'Needs input' : n.status;
    }
    function tone(n) {
        if (['failed', 'rejected'].includes(n.status))
            return 'bad';
        if (needs(n))
            return 'warn';
        if (n.status === 'running')
            return 'live';
        if (['complete', 'completed', 'success'].includes(n.status))
            return 'success';
        if (n.key === 'main')
            return 'primary';
        return n.active ? 'pending' : 'done';
    }
    let state;
    let selected = 'main', saving = false, offline = true, reading = false, challenge, revision = '', inspection = 0, lastRead = 0;
    const cards = new Map();
    const surface = window.piCanvas($);
    function cube() {
        const icon = el('span', 'cube');
        icon.setAttribute('aria-hidden', 'true');
        return icon;
    }
    function card(n) {
        let button = cards.get(n.key);
        if (!button) {
            button = el('button', 'agent');
            button.dataset.key = n.key;
            button.onclick = () => {
                selected = n.key;
                surface.reveal(button);
                updateSelection();
                if (matchMedia('(max-width: 760px)').matches)
                    root.querySelector('aside').scrollIntoView({ block: 'start' });
            };
            cards.set(n.key, button);
        }
        const stamp = JSON.stringify(n);
        button.classList.toggle('reviewing', !!state.review && (n.agentId ? n.agentId === state.review.agentId : n.key === 'main' && !state.review.agentId));
        if (button.stamp === stamp)
            return button;
        button.stamp = stamp;
        button.dataset.tone = tone(n);
        button.dataset.parent = n.parent === undefined && n.key !== 'main' ? 'main' : n.parent || '';
        const top = el('span', 'top');
        const title = el('strong', 'clip', n.title);
        title.title = n.title;
        top.append(cube(), title, el('span', 'badge', status(n)));
        const model = el('span', 'model clip', n.model || 'Model not reported');
        model.title = n.model || '';
        const info = el('span', 'row');
        const activity = el('span', 'clip', n.assignment || n.progress || (n.key === 'main' ? 'Coordinator' : 'No update yet'));
        activity.title = activity.textContent;
        info.append(activity, el('span', 'clock', elapsed(n)));
        const budget = el('span', 'row budget');
        const quota = n.remaining == null ? `${num(n.tokens)} tokens` : `7d left: ${n.remaining}%`;
        const tools = n.toolLimit ? `${num(n.toolCount)} / ${num(n.toolLimit)} tools` : quota;
        budget.append(el('span', '', `Ctx ${num(n.used)} / ${num(n.limit)}`), el('span', '', tools));
        const meter = el('progress');
        meter.max = n.limit || 1;
        meter.value = n.used || 0;
        meter.setAttribute('aria-label', 'Context usage');
        const header = el('span', 'node-head');
        header.append(top, model);
        const ports = el('span', 'row ports');
        const left = el('span', 'clip', n.tool || n.thinking || 'No current tool');
        left.title = left.textContent;
        const count = n.artifacts?.filter(f => f.type !== 'Command').length || 0;
        const files = count === 1 ? '1 artifact' : `${count} artifacts`;
        ports.append(left, el('span', '', count ? files : `${num(n.turns)} turns`));
        button.replaceChildren(header, ports, info, budget, meter);
        return button;
    }
    let topology = '', feedStamp = '';
    function drawTree(main, nodes) {
        const top = card(main);
        if (!top.parentElement)
            $('root').append(top);
        for (const n of nodes)
            card(n).querySelector('.clock').textContent = elapsed(n);
        const stamp = JSON.stringify(nodes.map(n => [n.key, n.parent]));
        if (stamp === topology)
            return;
        const reset = !topology;
        topology = stamp;
        const groups = new Map(), placed = new Set();
        for (const n of nodes) {
            const parent = n.parent === undefined ? 'main' : n.parent;
            if (!groups.has(parent))
                groups.set(parent, []);
            groups.get(parent).push(n);
        }
        function branch(n) {
            if (placed.has(n.key))
                return null;
            placed.add(n.key);
            const box = el('div', 'branch');
            box.dataset.key = n.key;
            box.append(cards.get(n.key));
            const children = groups.get(n.key) || [];
            if (children.length) {
                const nest = el('div', 'children');
                for (const child of children) {
                    const item = branch(child);
                    if (item)
                        nest.append(item);
                }
                box.append(nest);
            }
            return box;
        }
        const grid = $('agents');
        grid.replaceChildren();
        for (const n of groups.get('main') || []) {
            const item = branch(n);
            if (item)
                grid.append(item);
        }
        for (const n of nodes)
            if (!placed.has(n.key)) {
                const orphan = el('div', 'unknown');
                orphan.append(el('small', '', 'Parent not reported'), branch(n));
                grid.append(orphan);
            }
        surface.layout(reset);
    }
    function markdown(text) {
        const body = el('div', 'thought-md');
        window.piMarkdown(body, text, 'external');
        return body;
    }
    const toolLabels = new Map([
        ['read', 'File reads'], ['grep', 'Searches'], ['ls', 'Directory listings'], ['find', 'File searches'],
        ['write', 'Writes'], ['edit', 'Edits'], ['bash', 'Shell commands'], ['codemode', 'Code calls'],
        ['contact_supervisor', 'Supervisor requests'], ['subagent', 'Delegations']
    ]);
    function activity(n) {
        const calls = (n.artifacts || []).filter(file => file.type === 'Command');
        const counts = new Map();
        let running = 0, failed = 0;
        for (const call of calls) {
            const label = toolLabels.get(call.tool) || 'Other calls';
            counts.set(label, (counts.get(label) || 0) + 1);
            if (call.status === 'running')
                running++;
            if (call.status === 'failed')
                failed++;
        }
        const parts = [...counts].map(([label, count]) => `${label}: ${count}`);
        if (n.active && running)
            parts.push(`${running} in progress`);
        if (failed)
            parts.push(`${failed} failed`);
        if (!calls.length && n.toolCount)
            parts.push(`Tool calls: ${n.toolCount}`);
        if (!parts.length && n.active && n.tool)
            parts.push(`Using ${n.tool}`);
        return parts.join(' · ');
    }
    function displayUpdate(item) {
        if (item.key === 'main' || item.kind !== 'Message')
            return item;
        const match = /^DESK_(POST|QUESTION|REPLY)(?:\s*\[[\w-]+\])?\s*:\s*([\s\S]+)/i.exec(item.body);
        if (!match)
            return item;
        const labels = { POST: 'Update', QUESTION: 'Question', REPLY: 'Reply' };
        return { ...item, kind: labels[match[1].toUpperCase()], body: match[2] };
    }
    function showLive() {
        const area = $('stream-preview');
        const main = selected === 'main';
        const blocks = [];
        if (main && live && state && live.id === state.id) {
            if (live.summary && live.thinking)
                blocks.push(['Thinking', live.summary]);
            if (live.text)
                blocks.push(['Writing…', live.text]);
            for (const row of live.research || [])
                blocks.push([row.label, row.text]);
            for (const tool of live.tools)
                blocks.push([
                    `${tool.preparing ? 'Preparing' : 'Running'} · ${tool.name}`,
                    [tool.input, tool.output].filter(Boolean).join('\n')
                ]);
        }
        for (const child of state?.nodes || []) {
            if (!child.active || (!main && child.key !== selected))
                continue;
            if (child.writing)
                blocks.push([`${child.title} · Writing…`, child.writing]);
            if (child.reasoning)
                blocks.push([`${child.title} · Thinking`, child.reasoning]);
            if (child.liveTools?.length) {
                for (const tool of child.liveTools)
                    blocks.push([
                        `${child.title} · Running · ${tool.name}`, tool.output || ''
                    ]);
            }
            else if (child.tool)
                blocks.push([`${child.title} · Running`, child.tool]);
        }
        if ($('thoughts').hidden || !blocks.length) {
            if (!area.hidden) {
                area.hidden = true;
                area.replaceChildren();
            }
            return;
        }
        area.hidden = false;
        for (const [index, [label, text]] of blocks.entries()) {
            let row = area.children[index];
            if (!row) {
                row = el('div', 'live-item');
                row.append(el('strong', 'overline'), el('div', 'live-text'));
                area.append(row);
            }
            if (row.firstElementChild.textContent !== label)
                row.firstElementChild.textContent = label;
            if (row.lastElementChild.textContent !== text)
                row.lastElementChild.textContent = text;
        }
        while (area.childElementCount > blocks.length)
            area.lastElementChild.remove();
    }
    function liveFeed(items, empty) {
        const stamp = JSON.stringify([items, empty]);
        if (stamp === feedStamp)
            return;
        const list = $('feed');
        if ($('thoughts').hidden)
            return;
        feedStamp = stamp;
        const entries = items.map((item, index) => {
            const previous = list.children[index];
            const key = JSON.stringify(item);
            if (previous?.stamp === key)
                return previous;
            const row = el('article');
            row.stamp = key;
            const name = el('button', 'sender', item.title);
            name.onclick = () => cards.get(item.key)?.click();
            const when = item.at ? new Date(item.at).toLocaleTimeString('en-GB') : '';
            row.append(name, el('small', '', when), markdown(item.body));
            if (item.kind !== 'Message')
                row.prepend(el('small', 'kind', item.kind));
            return row;
        });
        if (!entries.length && empty)
            entries.push(el('small', 'feed-empty', empty));
        for (const [index, row] of entries.entries()) {
            const current = list.children[index];
            if (!current)
                list.append(row);
            else if (current !== row)
                current.replaceWith(row);
        }
        while (list.childElementCount > entries.length)
            list.lastElementChild.remove();
    }
    const lab = window.piExperiments({ $, ask });
    const library = window.piLibrary({ $, el, ask, lab });
    const showPending = (mode === 'workspace' || mode === 'editor') ? window.piPending(root, lifetime?.signal) : undefined;
    const prompts = window.piQuestions({
        node: el,
        button(label, title, handler, cls) {
            const b = el('button', cls, label);
            b.title = title;
            b.onclick = handler;
            return b;
        },
        async send(type, message) {
            const { id, nonce } = message;
            try {
                if (offline || state.id !== id)
                    throw new Error('Reconnect to this session first.');
                const result = await ask(type === 'answer' ? 'answer' : 'review', message);
                prompts.result({ id, nonce });
                $('notice').textContent = result.notice;
                void refresh();
            }
            catch (e) {
                prompts.result({ id, nonce, error: e.message });
            }
        }
    }, root);
    const panes = { thoughts: 'thoughts', runs: 'runs', artifacts: 'artifacts' };
    function timeline() {
        return $(Object.keys(panes).find(id => !$(id).hidden) || 'thoughts');
    }
    function keepPosition(force = false) {
        const pane = timeline();
        const top = pane.scrollTop;
        if (force || pane.scrollHeight - pane.clientHeight - top < 32)
            return () => { pane.scrollTop = pane.scrollHeight; };
        const edge = pane.getBoundingClientRect().top;
        const anchor = [...pane.querySelectorAll('article,details')].find(row => row.getBoundingClientRect().bottom > edge);
        const before = anchor?.getBoundingClientRect().top;
        return () => {
            pane.scrollTop = anchor?.isConnected ? pane.scrollTop + anchor.getBoundingClientRect().top - before : top;
        };
    }
    function showPane(name) {
        $('side').dataset.pane = name;
        for (const [tab, id] of Object.entries(panes)) {
            $(id).hidden = tab !== name;
            $(`tab-${tab}`).setAttribute('aria-pressed', String(tab === name));
        }
    }
    for (const name of Object.keys(panes))
        $(`tab-${name}`).onclick = () => { showPane(name); if (state)
            updateSelection(); keepPosition(true)(); };
    function showThoughts(n) {
        const main = n.key === 'main';
        const items = (state.feed || []).filter(entry => main || entry.key === n.key)
            .sort((a, b) => (a.at || Number.MAX_SAFE_INTEGER) - (b.at || Number.MAX_SAFE_INTEGER));
        const output = n.outputPreview?.kind === 'Recent output' ? undefined : n.outputPreview;
        const repeated = output && items.some(entry => entry.kind === 'Message' && entry.key === n.key &&
            entry.body.startsWith(output.text));
        const details = main ? '' : activity(n);
        const progress = main || !details ? n.progress : '';
        const preview = $('result-preview');
        const stamp = JSON.stringify([n.key, output, repeated, progress, details]);
        if (preview.stamp !== stamp) {
            preview.stamp = stamp;
            preview.replaceChildren();
            if (details)
                preview.append(el('div', 'overline', 'Activity'), el('div', 'agent-activity', details));
            if (output && !repeated) {
                const update = displayUpdate({ key: n.key, kind: 'Message', body: output.text });
                preview.append(el('div', 'overline', update.kind === 'Message' ? output.kind : update.kind), markdown(update.body));
            }
            else if (!output && progress && !items.some(entry => entry.body === progress)) {
                preview.append(el('div', 'overline', 'Latest update'), markdown(progress));
            }
        }
        const fallback = n.active ? 'Waiting for a public update…' : 'No public message recorded.';
        const empty = output || progress || n.writing || n.liveTools?.length || n.tool || main ? '' : fallback;
        liveFeed(items.map(displayUpdate), empty);
        showLive();
    }
    function describe(n) {
        $('agent-name').title = n.title;
        $('agent-name').textContent = n.title;
        $('agent-state').textContent = status(n);
        $('agent-state').dataset.tone = tone(n);
        $('agent-meta').textContent = [n.model, Number.isFinite(n.tokens) ? `${num(n.tokens)} tokens` : '', n.source === 'main' ? 'All agents' : ''].filter(Boolean).join(' · ') || 'Agent details';
        const panel = $('inspector');
        const stamp = JSON.stringify([n.key, n.model, n.thinking, n.tool, n.turns, n.toolCount, n.toolLimit, n.tokens,
            n.used, n.limit, n.remaining, n.tokenBudget, n.tokenSpend, n.timeout, n.assignment, n.progress]);
        if (panel.stamp === stamp) {
            const clock = panel.querySelector('.agent-duration');
            if (clock)
                clock.textContent = elapsed(n);
            return;
        }
        const detail = el('dl');
        const add = (name, value) => detail.append(el('dt', '', name), el('dd', '', value || '—'));
        add('Model', n.model);
        add('Thinking', n.thinking);
        if (n.source !== 'main') {
            add('Duration', elapsed(n));
            detail.lastElementChild.className = 'agent-duration';
        }
        add('Current tool', n.tool);
        if (n.source !== 'main') {
            add('Turns', num(n.turns));
            add('Tool calls', `${num(n.toolCount)} / ${num(n.toolLimit)}`);
            add('Tokens', num(n.tokens));
        }
        add('Context', `${num(n.used)} / ${num(n.limit)}`);
        if (n.remaining != null)
            add('7d remaining', `${n.remaining}%`);
        if (n.tokenBudget)
            add('Run tokens', `${num(n.tokenSpend)} / ${num(n.tokenBudget)}`);
        if (n.timeout)
            add('Run timeout', time(n.timeout));
        if (n.source === 'bg')
            add('Controls', 'Observe only');
        const fields = [detail];
        if (n.assignment)
            fields.push(el('div', 'overline', 'Assignment'), markdown(n.assignment));
        if (n.progress)
            fields.push(el('div', 'overline', 'Latest update'), markdown(n.progress));
        fields.push(el('small', '', '— = not reported by Pi'));
        panel.stamp = stamp;
        panel.replaceChildren(...fields);
    }
    $('log').ontoggle = () => { if (state && $('log').open)
        updateSelection(); };
    async function inspect(n, force) {
        const log = $('transcript');
        const stamp = JSON.stringify([n.key, n.started, n.active, state.connected]);
        const changed = revision !== stamp;
        if (changed) {
            revision = stamp;
            inspection++;
            lastRead = 0;
            $('log').hidden = n.source !== 'async' || !state.connected;
            log.textContent = 'Loading…';
        }
        if (!$('log').open || $('log').hidden || offline || (!changed && (!force || !n.active || Date.now() - lastRead < 4500)))
            return;
        const request = ++inspection;
        lastRead = Infinity;
        try {
            const result = await ask('inspect', { key: n.key, started: n.started });
            if (request !== inspection)
                return;
            const follow = changed || log.scrollTop + log.clientHeight >= log.scrollHeight - 20;
            if (log.textContent !== result.text)
                log.textContent = result.text;
            if (follow)
                log.scrollTop = log.scrollHeight;
        }
        catch (e) {
            if (request === inspection)
                log.textContent = e.message;
        }
        finally {
            if (request === inspection)
                lastRead = Date.now();
        }
    }
    function updateSelection() {
        const item = state.nodes.find(n => n.key === selected) ||
            state.nodes.find(n => n.workflowStepKey === selected) || state.main;
        const changed = $('log').dataset.agent !== item.key;
        if (changed) {
            $('log').open = false;
            $('log').dataset.agent = item.key;
            feedStamp = '';
        }
        selected = item.key;
        for (const [key, button] of cards)
            button.setAttribute('aria-pressed', String(key === selected));
        describe(item);
        showThoughts(item);
        library.focus(item.key);
        if (!$('runs').hidden)
            void inspect(item, true);
        if (changed)
            keepPosition(true)();
    }
    function buttons() {
        $('stop').disabled = saving || offline || !state?.canStop;
        const command = /^[!/]/.test($('draft').value.trimStart());
        const hint = $('command-hint');
        hint.hidden = !command;
        hint.textContent = command ? 'Fleet only sends messages to Main. Use Chat for supported commands or the Pi terminal for terminal-only actions.' : '';
        $('send').disabled = command || saving || offline || !state?.connected || state.main.waiting || !$('draft').value.trim();
        $('draft').disabled = offline || !state?.connected;
    }
    function render(next) {
        if (web) {
            if (!token)
                return;
            $('access').hidden = true;
            $('logout').hidden = false;
            document.body.classList.remove('locked');
        }
        const restore = keepPosition(!state || next.id !== state.id);
        offline = false;
        if (monitor) {
            const menu = $('sessions');
            const stamp = JSON.stringify(next.sessions);
            if (stamp !== sessionStamp) {
                const choices = next.sessions.map(item => {
                    const option = el('option', '', `${item.running} running · ${item.title}`);
                    option.value = item.id;
                    return option;
                });
                if (!next.id)
                    choices.unshift(el('option', '', 'Select a session'));
                menu.replaceChildren(...choices);
                sessionStamp = stamp;
            }
            session = next.id || session;
            menu.value = next.id;
            menu.disabled = !next.sessions.length;
            $('seen').textContent = `${next.sessions.length} sessions · ${new Date().toLocaleTimeString('en-GB')}`;
            $('empty').textContent = next.empty;
            $('root').hidden = !next.id;
            $('notice').textContent = '';
            if (state?.id !== next.id) {
                selected = 'main';
                topology = '';
                revision = '';
                feedStamp = '';
            }
        }
        state = next;
        const { nodes, main, connected } = state;
        if (state.chatOnly)
            $('stop').hidden = true;
        $('session').textContent = state.title;
        const label = connected ? 'Live' : 'Read only';
        $('connection').textContent = mode === 'demo' ? 'Demo' : label;
        $('connection').className = connected ? 'online' : '';
        const count = fn => nodes.filter(fn).length;
        const summary = [['Agents', nodes.length], ['Running', count(n => n.status === 'running')], ['Needs attention', count(needs)], ['Queued', count(n => n.active && n.status !== 'running')]];
        $('summary').replaceChildren(...summary.map(([label, value]) => {
            const metric = el('span', '', `${label} `);
            metric.append(el('b', '', value));
            return metric;
        }));
        const keep = new Set([main.key, ...nodes.map(n => n.key)]);
        const colors = JSON.stringify(nodes.map(n => tone(n)));
        if (colors !== $('map').dataset.tones) {
            $('map').dataset.tones = colors;
            surface.layout();
        }
        for (const [key, button] of cards)
            if (!keep.has(key)) {
                button.remove();
                cards.delete(key);
            }
        drawTree(main, nodes);
        lab.update(state);
        library.update(state);
        prompts.update({ id: state.id, title: state.title, bridge: state.bridge ?? connected, managed: connected }, state.questions || [], state.review);
        showPending?.(state.id, state.queue, state.review, item => ask('reviewShown', item));
        $('empty').hidden = !!nodes.length;
        updateSelection();
        buttons();
        restore();
    }
    function onSessionEvent(event) {
        if (!shared || lifetime?.signal.aborted || !event)
            return;
        if (event.artifacts && state && event.id === state.id) {
            selected = 'main';
            $('tab-artifacts').click();
            return;
        }
        if (event.reveal && state && event.id === state.id) {
            keepPosition(true)();
            return;
        }
        if (event.preview) {
            if (state && event.id !== state.id)
                return;
            live = event.preview;
            if (state && !$('thoughts').hidden) {
                const pane = $('thoughts');
                const follow = pane.scrollHeight - pane.clientHeight - pane.scrollTop < 32;
                showLive();
                if (follow)
                    pane.scrollTop = pane.scrollHeight;
            }
            return;
        }
        if (event.boardReset) {
            live = undefined;
            showLive();
            if (reading)
                resync = true;
            else
                void refresh();
            return;
        }
        if (!event.boardPatch)
            return;
        if (reading) {
            if (queued.length < 32)
                queued.push(event);
            else
                resync = true;
            return;
        }
        if (!state || event.id !== state.id || typeof event.revision !== 'number' || event.revision <= state.boardRevision)
            return;
        if (event.base !== state.boardRevision) {
            void refresh();
            return;
        }
        render({ ...state, ...event.patch, boardRevision: event.revision });
    }
    async function refresh() {
        if (reading || (web && !token) || lifetime?.signal.aborted || (embedded && !embedded.visible()))
            return;
        reading = true;
        const requested = session;
        try {
            const snapshot = await ask('state', shared ? { watch: true } : {});
            if (session === requested)
                render(snapshot);
        }
        catch (e) {
            offline = true;
            if (web && $('access').hidden === false && token)
                lock('Cannot load the dashboard. Check your tunnel and retry.');
            $('connection').textContent = 'Offline';
            $('connection').className = '';
            $('notice').textContent = e.message;
            buttons();
        }
        finally {
            reading = false;
            const buffered = queued;
            queued = [];
            if (resync || (monitor && requested && requested !== session)) {
                resync = false;
                void refresh();
            }
            else
                for (const event of buffered)
                    onSessionEvent(event);
        }
    }
    async function action(name, params) {
        if (saving || offline)
            return;
        saving = true;
        buttons();
        $('notice').textContent = '';
        try {
            const result = await ask(name, params);
            if (name === 'prepare') {
                $('description').textContent = result.description;
                challenge = result.code;
                $('confirm').closest('dialog').showModal();
            }
            else {
                if (name === 'message' && $('draft').value === params.text)
                    $('draft').value = '';
                $('notice').textContent = result.notice;
                void refresh();
            }
        }
        catch (e) {
            $('notice').textContent = e.message;
        }
        finally {
            saving = false;
            buttons();
        }
    }
    $('stop').onclick = () => action('prepare');
    $('cancel').onclick = () => $('confirm').closest('dialog').close();
    $('confirm').onclick = () => { $('confirm').closest('dialog').close(); void action('stop', { code: challenge }); };
    $('send').onclick = () => action('message', { text: $('draft').value });
    $('draft').oninput = buttons;
    $('draft').onkeydown = e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter')
        $('send').click(); };
    if (web) {
        const initial = location.hash.slice(1);
        history.replaceState(null, '', '/');
        $('access-scope').textContent = monitor ? 'Read-only monitor · Paste the key printed by observe.js.' : 'Paste the key displayed in your Pi terminal.';
        $('login').onsubmit = event => {
            event.preventDefault();
            void login($('key').value.trim());
        };
        $('logout').onclick = async () => {
            const currentToken = token;
            lock();
            try {
                await authRequest('/logout', currentToken);
            }
            catch { }
            finally {
                location.reload();
            }
        };
        if (!initial) {
            try {
                token = sessionStorage.getItem(storageKey);
            }
            catch { }
        }
        if (token)
            void refresh();
        else {
            lock();
            if (initial)
                void login(initial);
        }
    }
    else
        void refresh();
    const visibleRefresh = () => { if (!document.hidden)
        void refresh(); };
    const timer = shared ? undefined : setInterval(visibleRefresh, 1000);
    document.addEventListener('visibilitychange', visibleRefresh, { signal: lifetime?.signal });
    return {
        refresh: visibleRefresh,
        sessionEvent: onSessionEvent,
        dispose() {
            lifetime?.abort();
            clearInterval(timer);
            surface.dispose();
            library.reset();
            lab.reset();
        }
    };
}
Object.assign(window, { piGraph: createGraphComponent });
if (document.body.dataset.mode)
    createGraphComponent();

} else {
'use strict';
const createToolCardComponent = (() => {
    const icons = { ok: '✓', error: '✗', running: '…', cancelled: '⊘' };
    const duration = ms => ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
    function token(parent, kind, text) {
        const span = document.createElement('span');
        span.className = kind;
        span.textContent = text;
        parent.append(span);
    }
    function javascript(pre, text) {
        const re = /\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\x60(?:\\.|[^\x60\\])*\x60|\b(?:async|await|function|const|let|var|if|else|throw|return|try|catch|finally|for|of|in|new|true|false|null|undefined)\b|\b\d+(?:\.\d+)?\b|[a-zA-Z_$][\w$]*(?=\()/g;
        let end = 0;
        for (const match of text.matchAll(re)) {
            if (pre.childElementCount > 3000)
                break;
            pre.append(document.createTextNode(text.slice(end, match.index)));
            const part = match[0];
            let kind = 'keyword';
            if (part.startsWith('//'))
                kind = 'comment';
            else if (/^["'\x60]/.test(part))
                kind = 'literal';
            else if (/^\d/.test(part))
                kind = 'number';
            else if (text[match.index + part.length] === '(')
                kind = 'fn';
            token(pre, kind, part);
            end = match.index + part.length;
        }
        pre.append(document.createTextNode(text.slice(end)));
    }
    function code(node, text, kind) {
        const pre = node('pre', `tool-code ${kind}`);
        if (kind === 'diff') {
            for (const line of text.split('\n')) {
                let color = 'context';
                if (line.startsWith('+'))
                    color = 'added';
                if (line.startsWith('-'))
                    color = 'removed';
                token(pre, color, `${line}\n`);
            }
        }
        else if (kind === 'js' || kind === 'json')
            javascript(pre, text);
        else
            pre.textContent = text;
        return pre;
    }
    function nested(node, msg) {
        const box = node('div', 'nested');
        if (msg.earlier)
            box.append(node('div', 'meta', `… ${msg.earlier} earlier calls`));
        for (const call of msg.calls) {
            const row = node('div', 'nested-call');
            const mark = node('span', `state-${call.status}`, icons[call.status] || '·');
            row.append(mark, node('strong', '', call.name));
            if (call.args)
                row.append(node('span', 'tool-args', call.args));
            if (Number.isFinite(call.durationMs))
                row.append(node('span', 'meta', duration(call.durationMs)));
            if (call.error)
                row.append(node('div', 'error', call.error));
            box.append(row);
        }
        return box;
    }
    function clock(el) {
        el.textContent = `Elapsed ${duration(Math.max(0, Date.now() - Number(el.dataset.start)))}`;
    }
    if (typeof setInterval === 'function')
        setInterval(() => {
            for (const el of document.querySelectorAll('.tool-clock[data-start]'))
                clock(el);
        }, 1000);
    return function renderTool(msg, { node, button, send }) {
        let state = 'ok';
        if (msg.failed)
            state = 'error';
        else if (msg.running || msg.preparing)
            state = 'running';
        else if (msg.unconfirmed)
            state = 'unknown';
        const card = node('div', `tool-line card-${state}`);
        if (!msg.expanded)
            card.classList.add('tool-preview');
        const head = node('div', 'tool-head');
        const status = node('span', `state-${state}`, icons[state] || '○');
        if (msg.unconfirmed)
            status.title = 'Call recorded, no result yet';
        head.append(status, node('strong', 'tool-name', msg.text));
        if (msg.userShell) {
            head.append(node('span', 'meta', msg.excluded ? 'Excluded from context' : 'In context'));
            if (msg.cancelled)
                head.append(node('span', 'meta', 'Cancelled'));
            else if (Number.isInteger(msg.exitCode))
                head.append(node('span', 'meta', `Exit ${msg.exitCode}`));
        }
        if (msg.target) {
            const label = `${msg.target}${msg.range || ''}`;
            if (msg.files?.includes(msg.target)) {
                head.append(button(label, msg.target, () => send('open', { target: msg.target }), 'link'));
            }
            else
                head.append(node('span', 'target', label));
        }
        if (msg.timeout)
            head.append(node('span', 'meta', `timeout ${msg.timeout}s`));
        if (msg.preparing)
            head.append(node('span', 'meta', 'preparing…'));
        if (msg.running)
            head.append(node('span', 'state-running', 'running…'));
        card.append(head);
        if (msg.source) {
            const copy = button('Copy', 'Copy displayed code', async () => {
                try {
                    await navigator.clipboard.writeText(msg.source);
                    copy.textContent = 'Copied';
                }
                catch {
                    copy.textContent = 'Select code manually';
                }
            }, 'quiet copy-tool');
            head.append(copy);
            const shell = msg.kind === 'shell';
            card.append(code(node, shell ? `$ ${msg.source}` : msg.source, msg.kind));
        }
        if (msg.inputCut)
            card.append(node('div', 'meta', '…'));
        for (const output of msg.outputs || [])
            card.append(button(`Open output · ${output.title}`, output.kind, () => send('openOutput', { key: output.key }), 'link agent-output-link'));
        if (msg.calls?.length)
            card.append(nested(node, msg));
        if (msg.output) {
            const part = node('pre', 'tool-output', msg.output);
            if (msg.text === 'codemode' || msg.text === 'bash')
                part.classList.add('short-output');
            if (msg.text === 'bash')
                part.classList.add('tail-output');
            if (msg.failed)
                part.classList.add('error');
            card.append(part);
        }
        if (msg.outputCut && msg.text !== 'read')
            card.append(node('div', 'meta', '…'));
        for (const file of msg.files || []) {
            if (file === msg.target)
                continue;
            const title = file === msg.fullOutputPath ? `Full output: ${file}` : file;
            card.append(button(title, file, () => send('open', { target: file }), 'link'));
        }
        if (msg.lens && msg.text !== 'lens_diagnostics' && msg.text !== 'lens_diagnostic_mark') {
            const report = node('details', 'lens-report');
            report.append(node('summary', '', 'Pi Lens'), node('pre', '', msg.lens));
            card.append(report);
        }
        const foot = node('div', 'tool-foot');
        if (msg.running && msg.started) {
            const timer = node('span', 'meta tool-clock');
            timer.dataset.start = String(msg.started);
            clock(timer);
            foot.append(timer);
        }
        else if (Number.isFinite(msg.durationMs)) {
            foot.append(node('span', 'meta', `Took ${duration(msg.durationMs)}`));
        }
        if (msg.more || msg.source || msg.output) {
            const label = msg.expanded ? 'Collapse' : 'Expand';
            const toggle = button(label, `${label} · Ctrl+O — all tools`, () => send('expandTools', { callId: msg.callId }), 'link expand-tool');
            toggle.setAttribute('aria-expanded', String(msg.expanded));
            foot.append(toggle);
            card.addEventListener('click', event => {
                if (toggle.hidden || event.defaultPrevented || event.target.closest('button,a,input,select,textarea,details'))
                    return;
                const selection = window.getSelection?.();
                if (selection && !selection.isCollapsed && selection.containsNode?.(card, true))
                    return;
                toggle.click();
            });
            toggle.hidden = !msg.more && !msg.expanded;
            card.classList.toggle('clickable', !toggle.hidden);
            card.measurePreview = () => {
                if (msg.expanded)
                    return;
                let clipped = Boolean(msg.more);
                for (const part of card.querySelectorAll('pre')) {
                    if (part.scrollHeight > part.clientHeight + 1) {
                        clipped = true;
                        if (part.classList.contains('tail-output'))
                            part.scrollTop = part.scrollHeight;
                    }
                }
                toggle.hidden = !clipped;
                card.classList.toggle('clickable', clipped);
            };
        }
        if (foot.childElementCount)
            card.append(foot);
        return card;
    };
})();
Object.assign(window, { piToolCard: createToolCardComponent });

'use strict';
const createLinksComponent = function piLinks(box, items, { node, button, open }) {
    const prior = box.querySelector('.link-search');
    const field = prior || node('input', 'link-search');
    field.type = 'search';
    field.placeholder = 'Filter titles or URLs';
    field.setAttribute('aria-label', field.placeholder);
    const tabs = node('div', 'domain-tabs');
    const results = node('div', 'link-results');
    const hosts = ['', ...new Set(items.map(item => item.group).filter(Boolean).sort())];
    let host = hosts.includes(field.dataset.host) ? field.dataset.host : '';
    let selected = 0;
    let rows = [];
    function highlight() {
        rows.forEach((row, i) => { row.classList.toggle('picked', i === selected); });
        rows[selected]?.scrollIntoView?.({ block: 'nearest' });
    }
    function filter() {
        const query = field.value.trim().toLowerCase();
        const visible = items.filter(item => (!host || item.group === host) &&
            [item.target, item.label].some(value => value?.toLowerCase().includes(query)));
        rows = visible.map(item => {
            const row = button('', item.target, () => open(item.target), 'resource-item web-link');
            row.dir = 'ltr';
            row.append(node('strong', 'ell', item.label || item.target));
            if (item.label && item.label !== item.target)
                row.append(node('span', 'meta ell', item.target));
            return row;
        });
        selected = 0;
        results.replaceChildren(...rows);
        if (!rows.length)
            results.append(node('p', 'muted', items.length ? 'No matching links.' : 'No links in this session.'));
        if (rows.length)
            rows[0].classList.add('picked');
        results.scrollTop = 0;
    }
    function select(index, focus) {
        host = hosts[(index + hosts.length) % hosts.length];
        field.dataset.host = host;
        for (const [i, el] of [...tabs.children].entries()) {
            el.setAttribute('aria-pressed', String(hosts[i] === host));
            if (hosts[i] === host)
                el.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
        }
        filter();
        if (focus)
            field.focus();
    }
    hosts.forEach((domain, i) => {
        const count = domain ? items.filter(x => x.group === domain).length : items.length;
        const label = domain || 'All';
        const tab = button(`${label} · ${count}`, label, () => select(i, true), 'domain-tab');
        tabs.append(tab);
    });
    field.oninput = filter;
    field.onkeydown = e => {
        if (e.isComposing || e.ctrlKey || e.metaKey || e.shiftKey)
            return;
        if (e.key === 'Enter')
            rows[selected]?.click();
        else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            selected = Math.max(0, Math.min(rows.length - 1, selected + (e.key === 'ArrowUp' ? -1 : 1)));
            highlight();
        }
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            if (field.value && !e.altKey)
                return;
            select(hosts.indexOf(host) + (e.key === 'ArrowLeft' ? -1 : 1), true);
        }
        else
            return;
        e.preventDefault();
    };
    if (prior) {
        prior.nextElementSibling.replaceWith(tabs);
        prior.nextElementSibling.nextElementSibling.replaceWith(results);
    }
    else {
        box.replaceChildren(field, tabs, results);
        field.focus();
    }
    select(hosts.indexOf(host), false);
};
Object.assign(window, { piLinks: createLinksComponent });

'use strict';
function createProfile() {
    const row = document.createElement('div');
    row.className = 'team-row research-profile';
    const mode = document.createElement('select'), topic = document.createElement('select');
    const help = document.createElement('small');
    function option(label, value) {
        const o = document.createElement('option');
        o.textContent = label;
        o.value = value;
        return o;
    }
    mode.setAttribute('aria-label', 'Swarm mode');
    topic.setAttribute('aria-label', 'Research skill');
    mode.append(option('Standard', 'standard'), option('Research', 'research'));
    function update() {
        topic.hidden = mode.value !== 'research';
        row.classList.toggle('research-enabled', !topic.hidden);
        help.textContent = topic.hidden ? '' : 'Review selected skills before launch.';
    }
    mode.onchange = update;
    row.append(mode, topic, help);
    function setTopics(topics) {
        const previous = topic.value;
        topic.replaceChildren(option('Auto · match task', 'auto'), option('General research', 'general'), ...topics.map(t => option(t.label, t.id)));
        const match = [...topic.options].find(item => item.value === previous);
        if (match)
            match.selected = true;
        update();
    }
    function reset(topics = []) {
        mode.selectedIndex = 0;
        topic.replaceChildren();
        setTopics(topics);
    }
    reset();
    return {
        row,
        reset,
        setTopics,
        agentTopic() {
            const field = topic.cloneNode(true);
            field.hidden = false;
            field.className = 'agent-topic';
            field.setAttribute('aria-label', 'Agent research skill');
            field.prepend(option('Use swarm selection', ''));
            field.selectedIndex = 0;
            return field;
        },
        value: () => (mode.value === 'research' ? { mode: 'research', topic: topic.value || 'auto' } : {}),
    };
}
function createTeam(send) {
    function el(tag, text = '') {
        const element = document.createElement(tag);
        element.textContent = text;
        return element;
    }
    function button(label, click) {
        const b = el('button', label);
        b.type = 'button';
        b.className = 'secondary';
        b.onclick = click;
        return b;
    }
    function option(label, value) {
        const o = el('option', label);
        o.value = value;
        return o;
    }
    function field(label, element) {
        const row = el('label', label);
        element.setAttribute('aria-label', label);
        row.append(element);
        return row;
    }
    function fill(select, items) {
        const values = new Set([...select.options].filter(item => item.selected).map(item => item.value));
        const stamp = JSON.stringify(items.map(item => [item.textContent, item.value]));
        if (stamp === select.dataset.stamp)
            return;
        select.dataset.stamp = stamp;
        select.replaceChildren(...items);
        for (const item of items)
            if (values.has(item.value))
                item.selected = true;
    }
    const panel = el('section');
    panel.className = 'team-panel';
    panel.hidden = true;
    const summary = el('div'), advice = el('div'), queue = el('div'), threads = el('div'), notice = el('div');
    notice.setAttribute('role', 'status');
    notice.className = 'team-notice';
    const goal = el('textarea');
    goal.rows = 2;
    goal.maxLength = 1500;
    const limit = el('select');
    for (const n of [1, 2, 3, 4])
        limit.append(option(String(n), String(n)));
    const title = el('textarea');
    title.rows = 2;
    title.maxLength = 1000;
    const model = el('select'), role = el('select'), needs = el('select'), target = el('select');
    needs.multiple = true;
    needs.size = 3;
    const text = el('textarea');
    text.rows = 2;
    text.maxLength = 3000;
    const replying = el('div');
    let current, agents = [], team, serial = 0, pending = 0, operation = '', parent = '', last = '', dirty = false, visible = false;
    let roles = [], models = [];
    const toggle = button('Team', () => {
        panel.hidden = !panel.hidden;
        toggle.setAttribute('aria-expanded', String(!panel.hidden));
        if (!panel.hidden)
            request(models.length ? 'state' : 'catalog');
    });
    toggle.classList.add('team-toggle');
    toggle.setAttribute('aria-expanded', 'false');
    const save = button('Save goal', () => request('settings', { goal: goal.value, limit: Number(limit.value) }));
    const pause = button('Pause queue', () => request('pause', { paused: !team.paused }));
    const director = button('Queue Director', () => enqueue('director'));
    const add = button('Queue task', () => enqueue('task'));
    const post = button('Post', () => request('post', { text: text.value, parent: parent || undefined }));
    const cancel = button('Cancel reply', () => replyTo());
    const form = el('div');
    form.className = 'team-form';
    const settings = el('div');
    settings.className = 'team-row';
    settings.append(field('Parallel runs', limit), save, pause, button('Refresh', () => request('catalog')));
    const profile = createProfile();
    const assignment = el('div');
    assignment.className = 'team-row';
    assignment.append(field('Role', role), field('Model', model));
    const actions = el('div');
    actions.className = 'team-row';
    actions.append(add, director);
    form.append(field('Team goal', goal), settings, summary, el('h3', 'Director'), advice, profile.row, assignment, field('Assignment', title), field('Depends on · optional', needs), actions, el('small', 'Queueing never starts an agent. Review each launch separately.'));
    const compose = el('div');
    compose.className = 'team-row';
    compose.append(post, cancel);
    const queueTitle = el('h3', 'Queue');
    queueTitle.className = 'team-queue-title';
    panel.append(notice, form, queueTitle, queue, el('h3', 'Shared board'), replying, field('Message', text), compose, field('Relay a post to', target), threads);
    goal.oninput = limit.onchange = () => {
        dirty = true;
    };
    function replyTo(item) {
        parent = item?.id || '';
        cancel.hidden = !parent;
        replying.textContent = item ? `Reply to ${item.author}: ${item.text.slice(0, 100)}` : '';
        post.textContent = item ? 'Post reply' : 'Post';
        if (item)
            text.focus();
    }
    replyTo();
    function request(action, params = {}) {
        if (!current?.managed || pending || panel.hidden)
            return;
        pending = ++serial;
        operation = action;
        if (action !== 'state')
            notice.textContent = ['launch', 'relay'].includes(action)
                ? 'Waiting for your confirmation…'
                : 'Updating…';
        panel.setAttribute('aria-busy', 'true');
        send('team', { request: pending, action, ...params });
    }
    function enqueue(kind, source) {
        if (!role.value || !model.value) {
            notice.textContent = 'Refresh the model catalog first.';
            return;
        }
        const deps = kind === 'task' ? [...needs.options].filter(o => o.selected).map(o => o.value) : [];
        request('queue', {
            ...profile.value(),
            kind,
            title: title.value,
            role: role.value,
            model: model.value,
            needs: source ? [source.id] : deps,
        });
    }
    function taskRow(job) {
        const card = el('article');
        card.className = 'team-card';
        card.append(el('strong', job.title), el('small', `${job.status} · ${job.role} · ${job.model}`));
        if (job.mode === 'research')
            card.append(el('small', ['Research', job.kind === 'director' ? 'Director' : 'Swarm', job.topic].filter(Boolean).join(' · ')));
        if (job.run)
            card.append(el('small', `Run ${job.run}`));
        if (job.needs.length)
            card.append(el('small', `Depends on: ${job.needs.map(id => team.jobs.find(j => j.id === id)?.title).join(', ')}`));
        const bar = el('div');
        bar.className = 'team-row';
        if (job.status === 'unconfirmed' || job.status === 'unknown' || job.status === 'submitted') {
            bar.append(button('Reconcile', () => request('reconcile', { job: job.id })));
        }
        if (job.status === 'ready') {
            const launch = button('Review launch', () => request('launch', { job: job.id }));
            launch.disabled = team.available === 0;
            bar.append(launch);
        }
        if (team.unreviewed.includes(job.id)) {
            const review = button('Queue independent review', () => enqueue('review', job));
            review.title = 'Uses the role and model selected above. Choose a different role or model.';
            bar.append(review);
        }
        if (!job.run &&
            ['ready', 'blocked', 'paused'].includes(job.status) &&
            !team.jobs.some(j => j.needs.includes(job.id))) {
            bar.append(button('Remove', () => request('remove', { job: job.id })));
        }
        if (bar.childElementCount)
            card.append(bar);
        return card;
    }
    function renderPosts() {
        const byId = new Set(team.posts.map(p => p.id));
        const children = new Map();
        for (const entry of team.posts) {
            const root = byId.has(entry.parent) ? entry.parent : '';
            if (!children.has(root))
                children.set(root, []);
            children.get(root).push(entry);
        }
        const visited = new Set();
        function thread(item, depth = 0) {
            const card = el('article');
            card.className = depth ? 'team-card team-reply' : 'team-card';
            visited.add(item.id);
            card.append(el('strong', item.author), el('small', `${item.kind} · ${new Date(item.at).toLocaleString()}`), el('p', item.text));
            if (item.artifacts?.length)
                card.append(el('small', `Artifacts: ${item.artifacts.join(', ')}`));
            const buttons = el('div');
            buttons.className = 'team-row';
            buttons.append(button('Reply', () => replyTo(item)));
            if (target.options.length)
                buttons.append(button('Review relay', () => request('relay', { post: item.id, runKey: target.value })));
            card.append(buttons);
            for (const row of children.get(item.id) || [])
                if (!visited.has(row.id))
                    card.append(thread(row, depth + 1));
            return card;
        }
        threads.replaceChildren(...(children.get('') || []).reverse().map(p => thread(p)));
        if (!team.posts.length)
            threads.append(el('small', 'No posts yet. Confirmed launches, results and questions will appear here.'));
    }
    function draw() {
        if (!team)
            return;
        const signature = JSON.stringify([team, agents.map(a => [a.key, a.status]), roles, models]);
        if (signature === last)
            return;
        last = signature;
        if (!dirty) {
            goal.value = team.goal;
            limit.value = String(team.limit);
        }
        pause.textContent = team.paused ? 'Resume queue' : 'Pause queue';
        summary.textContent = `${team.available} of ${team.limit} slots free · ${team.questions} open questions`;
        advice.replaceChildren(...team.advice.map(note => el('p', note)));
        fill(role, roles.map(name => option(name, name)));
        fill(model, models.map(name => option(name, name)));
        fill(needs, team.jobs.map(j => option(`${j.title} · ${j.status}`, j.id)));
        fill(target, agents
            .filter(a => a.active && a.key.startsWith('async:'))
            .map(a => option(`${a.title} · ${a.model || a.id}`, a.key)));
        target.disabled = !target.options.length;
        queue.replaceChildren(...team.jobs.map(taskRow));
        if (!team.jobs.length)
            queue.append(el('small', 'No queued tasks.'));
        renderPosts();
    }
    function reply(data) {
        if (data.id !== current?.id || !pending || data.request !== pending)
            return;
        pending = 0;
        panel.setAttribute('aria-busy', 'false');
        if (data.error || !data.result) {
            notice.textContent = data.error || 'Team unavailable.';
            return;
        }
        if (operation === 'settings') {
            dirty = false;
            last = '';
        }
        if (operation === 'post') {
            text.value = '';
            replyTo();
        }
        if (operation === 'queue') {
            title.value = '';
            needs.selectedIndex = -1;
        }
        if (operation !== 'state')
            notice.textContent = data.result.notice || '';
        team = data.result.team;
        if (data.result.models) {
            profile.setTopics(data.result.researchTopics || []);
            roles = data.result.roles;
            models = data.result.models;
        }
        draw();
    }
    if (typeof setInterval === 'function')
        setInterval(() => {
            if (visible && !document.hidden && !panel.hidden && !pending)
                request('state');
        }, 2500);
    return {
        panel,
        toggle,
        reply,
        reconnect() {
            const uncertain = pending && !['catalog', 'state'].includes(operation);
            pending = 0;
            panel.setAttribute('aria-busy', 'false');
            if (uncertain)
                notice.textContent = 'Connection restored. Check the board and Pi before retrying. Nothing was resent.';
            if (visible && !panel.hidden)
                request(models.length ? 'state' : 'catalog');
        },
        visible(value) {
            visible = value;
            if (value && !panel.hidden)
                request('state');
        },
        update(session, runs) {
            if (current?.id !== session?.id || !session?.managed) {
                panel.hidden = true;
                toggle.setAttribute('aria-expanded', 'false');
                pending = 0;
                panel.setAttribute('aria-busy', 'false');
                last = '';
                team = undefined;
                profile.reset();
                models = [];
                roles = [];
                dirty = false;
                goal.value = title.value = text.value = notice.textContent = '';
                replyTo();
                for (const node of [needs, role, model, target, advice, queue, threads, summary]) {
                    node.replaceChildren();
                    delete node.dataset.stamp;
                }
            }
            current = session;
            agents = runs;
            toggle.disabled = !session?.managed;
            if (!panel.hidden)
                draw();
        },
    };
}
Object.assign(window, { piTeam: createTeam, piProfile: createProfile });

'use strict';
const createFleetComponent = function piFleet({ node, button, send, openChat }) {
    const panel = document.getElementById('fleet');
    const main = panel.parentElement;
    const graph = node('div', 'fleet-graph');
    const plan = node('div', 'fleet-plan');
    const detail = node('div', 'fleet-detail');
    const receipt = node('pre', 'fleet-reply');
    const toolbar = node('div', 'toolbar');
    const add = button('New swarm', 'Plan a parallel review', () => request('catalog'), 'primary');
    const team = window.piTeam(send);
    toolbar.append(button('← Chat', 'Return to chat', () => toggle(false), 'secondary'), add, team.toggle);
    const controls = node('div', 'fleet-filters');
    const search = node('input', 'fleet-search');
    search.type = 'search';
    search.placeholder = 'Filter by agent, model, task or tool';
    search.setAttribute('aria-label', search.placeholder);
    const counters = node('div', 'fleet-counters');
    controls.append(counters, search);
    panel.append(toolbar, team.panel, plan, receipt, controls, graph);
    let current, nodes = [], selected, pending, last, focus, serial = 0, filter = 'All';
    search.oninput = () => draw();
    function timeText(ms) {
        const seconds = Math.max(0, Math.floor(ms / 1000));
        const mm = String(Math.floor(seconds / 60) % 60).padStart(2, '0');
        const ss = String(seconds % 60).padStart(2, '0');
        return seconds >= 3600 ? `${Math.floor(seconds / 3600)}:${mm}:${ss}` : `${mm}:${ss}`;
    }
    if (typeof setInterval === 'function')
        setInterval(() => {
            if (panel.hidden)
                return;
            for (const clock of graph.querySelectorAll('time[data-start]'))
                clock.textContent = timeText(Date.now() - Number(clock.dataset.start));
        }, 1000);
    function category(item) {
        if (item.attention || ['failed', 'rejected', 'partial', 'paused', 'unknown'].includes(item.status))
            return 'Attention';
        if (['pending', 'queued'].includes(item.status))
            return 'Queued';
        return item.active ? 'Running' : 'Finished';
    }
    function taskPath(taskId) {
        let id = taskId;
        const path = [], seen = new Set();
        while (id && !seen.has(id)) {
            seen.add(id);
            const task = current.tasks.find(t => t.id === id);
            if (!task)
                break;
            path.unshift(task.title);
            id = task.parent;
        }
        return path.join(' / ');
    }
    function toggle(visible = panel.hidden) {
        panel.hidden = !visible;
        team.visible(visible);
        main.classList.toggle('fleet-mode', visible);
        if (visible)
            draw();
        else
            receipt.textContent = '';
    }
    let operation = '';
    function reconnect() {
        team.reconnect();
        if (!pending)
            return;
        pending = undefined;
        add.disabled = !current?.managed;
        const submit = plan.querySelector('.fleet-launch');
        if (submit)
            submit.disabled = false;
        receipt.textContent = ['launch', 'steer', 'stop'].includes(operation)
            ? 'Connection restored. Check Pi before retrying. Nothing was resent.'
            : 'Connection restored. Please repeat your request.';
        drawDetail();
    }
    function request(action, extra = {}) {
        if (pending || !current?.managed)
            return;
        pending = ++serial;
        operation = action;
        receipt.classList.remove('error');
        receipt.textContent = action === 'launch' ? 'Waiting for launch confirmation…' : 'Contacting pi-subagents…';
        send('fleet', { action, request: pending, ...extra });
        add.disabled = true;
        drawDetail();
    }
    function reply(message) {
        if (!pending || message.id !== current?.id || message.request !== pending)
            return;
        pending = undefined;
        add.disabled = !current.managed;
        receipt.classList.toggle('error', !!message.error);
        receipt.textContent = message.error || message.text || '';
        if (message.models)
            composer(message);
        if (message.submitted)
            plan.replaceChildren();
        const submit = plan.querySelector('.fleet-launch');
        if (submit)
            submit.disabled = false;
        drawDetail();
        if (receipt.textContent)
            receipt.scrollIntoView?.({ block: 'nearest' });
    }
    function choices(label, values, preferred) {
        const select = node('select');
        select.setAttribute('aria-label', label);
        for (const value of values) {
            const option = node('option', '', value);
            option.value = value;
            if (value === preferred)
                option.selected = true;
            select.append(option);
        }
        return select;
    }
    function composer({ models, roles, researchTopics }) {
        const profile = window.piProfile();
        profile.reset(researchTopics);
        const brief = node('textarea');
        brief.placeholder = 'Shared brief: goal, files, constraints and expected result';
        brief.setAttribute('aria-label', 'Shared brief');
        brief.rows = 3;
        brief.maxLength = 4000;
        const task = current.tasks.find(t => t.id === focus);
        brief.value = task?.title || '';
        const lanes = node('div', 'lanes');
        const plus = button('+ Agent', 'Add a parallel agent', () => lane(''), 'secondary');
        const submit = button('Review launch', 'Confirm roles, models and tasks before launch', () => {
            const rows = [...lanes.children].map(row => {
                const [agent, model, skill] = row.querySelectorAll('select');
                const topic = skill.value && profile.value().mode === 'research' ? skill.value : undefined;
                return { agent: agent.value, model: model.value, focus: row.querySelector('input').value, topic };
            });
            if (!brief.value.trim()) {
                brief.focus();
                return;
            }
            if (pending)
                return;
            submit.disabled = true;
            request('launch', { ...profile.value(), brief: brief.value, lanes: rows, taskId: task?.id });
        }, 'fleet-launch');
        function lane(hint) {
            if (lanes.childElementCount >= 4)
                return;
            const row = node('div', 'lane');
            const role = choices('Agent role', roles, 'reviewer');
            const preferred = models.find(value => value.endsWith(`/${current.model}`)) || models[0];
            const model = choices('Model', models, preferred);
            const note = node('input');
            note.placeholder = 'Focus for this agent';
            note.value = hint;
            note.maxLength = 500;
            note.setAttribute('aria-label', 'Agent focus');
            const remove = button('×', 'Remove agent', () => {
                if (lanes.childElementCount > 1)
                    row.remove();
                plus.disabled = false;
            });
            row.append(role, model, remove, note, profile.agentTopic());
            lanes.append(row);
            plus.disabled = lanes.childElementCount >= 4;
        }
        lane('Correctness and edge cases');
        lane('Test coverage and regressions');
        const commands = node('div', 'toolbar');
        commands.append(plus, button('Cancel', 'Discard plan', () => plan.replaceChildren()), submit);
        plan.replaceChildren(node('strong', '', task ? `Parallel review · ${task.title}` : 'Parallel review'), node('p', 'muted', '1–4 independent agents · fresh context · choose a model per agent'), profile.row, brief, lanes, commands);
        brief.focus();
    }
    function drawDetail() {
        detail.replaceChildren();
        const item = nodes.find(n => n.key === selected);
        if (!item)
            return;
        detail.append(node('strong', '', item.title), node('div', 'meta', [item.model, item.status, item.id].filter(Boolean).join(' · ')));
        const stats = [item.agent, item.turns ? `${item.turns} turns` : '', item.toolCount ? `${item.toolCount} tools` : ''].filter(Boolean);
        if (stats.length)
            detail.append(node('div', 'meta', stats.join(' · ')));
        if (item.progress || item.tool)
            detail.append(node('p', '', item.progress || item.tool));
        if (item.attention && item.active)
            detail.append(node('span', 'attention-note', 'Check the transcript or steer the agent.'));
        const worker = current.agents.find(w => w.id === item.key);
        if (worker && current.tasks.length) {
            const select = node('select');
            select.setAttribute('aria-label', 'Assign to task');
            for (const task of [{ id: '', title: 'Unassigned' }, ...current.tasks]) {
                const option = node('option', '', task.title);
                option.value = task.id;
                option.selected = task.id === worker.task;
                select.append(option);
            }
            select.onchange = () => send('assign', { agent: worker.id, task: select.value });
            detail.append(select);
        }
        if (!item.displayOnly)
            detail.append(button('Open output', 'Show recorded result in Pioneer', () => send('openOutput', { key: item.key }), 'secondary open-output'));
        if (!current.managed || item.displayOnly)
            return;
        const commands = node('div', 'toolbar');
        function action(label, method) {
            const control = button(label, label, () => request(method, { key: item.key }), 'secondary');
            control.disabled = !!pending;
            commands.append(control);
        }
        if (item.single || item.inspectId) {
            commands.append(button('Open chat', 'Read this subagent’s messages', () => {
                toggle(false);
                openChat(item);
            }, 'primary open-child-chat'));
        }
        action('Transcript', 'status');
        if (item.active) {
            action('Steer', 'steer');
            if (item.single || item.childId)
                action('Stop', 'stop');
        }
        detail.append(commands);
    }
    function agentCard(item) {
        const leaf = button('', `${item.title} · ${item.model || item.id}`, () => {
            selected = selected === item.key ? undefined : item.key;
            draw();
            if (selected)
                detail.scrollIntoView?.({ block: 'nearest' });
        }, 'fleet-node');
        leaf.setAttribute('aria-pressed', String(selected === item.key));
        leaf.dataset.bucket = category(item);
        leaf.dataset.state = item.status;
        const top = node('div', 'fleet-node-head');
        const state = item.attention && item.active ? 'Needs attention' : item.status;
        top.append(node('span', 'fleet-state', state));
        if (item.started && (item.active || item.ended)) {
            const elapsed = node('time', '', timeText((item.ended || Date.now()) - item.started));
            if (item.active)
                elapsed.dataset.start = String(item.started);
            top.append(elapsed);
        }
        leaf.append(top, node('strong', 'fleet-name', item.title), node('span', 'meta fleet-model', item.model || 'Model not reported'));
        const action = item.active ? item.tool || item.progress : item.progress;
        if (action)
            leaf.append(node('code', 'fleet-action', action));
        return leaf;
    }
    function draw() {
        if (!current || panel.hidden)
            return;
        add.disabled = !!pending || !current.managed;
        const previouslyFocused = document.activeElement?.closest?.('.fleet-node');
        graph.replaceChildren();
        counters.replaceChildren();
        const categories = ['All', 'Attention', 'Running', 'Queued', 'Finished'];
        const buckets = new Map(categories.map(name => [name, 0]));
        const matches = (item, name) => name === 'All' || category(item) === name ||
            (name === 'Running' && item.status === 'running');
        for (const name of categories)
            buckets.set(name, nodes.filter(item => matches(item, name)).length);
        for (const [label, total] of buckets) {
            const help = label === 'Attention' ? 'Failures, paused agents and running agents waiting for input' : label;
            const choice = button('', help, () => {
                filter = label;
                draw();
            }, 'fleet-counter');
            choice.append(node('strong', '', total), node('span', '', label));
            choice.setAttribute('aria-pressed', String(label === filter));
            choice.dataset.bucket = label;
            counters.append(choice);
        }
        const root = node('div', 'fleet-root');
        const status = current.busy ? 'Running' : 'Idle';
        const waiting = current.waiting || current.questionCount;
        const owner = current.managed ? status : 'History';
        root.append(node('span', 'caption', 'Parent session'), node('strong', '', current.title), node('span', 'meta', [current.model, waiting ? 'Waiting for input' : owner].filter(Boolean).join(' · ')));
        graph.append(root);
        if (!current.managed)
            graph.append(node('p', 'muted', 'Resume or connect to manage this fleet.'));
        if (!nodes.length) {
            graph.append(node('p', 'muted', 'No retained agents. New swarm starts independent reviews.'));
            return;
        }
        const groups = new Map();
        const query = (search.value || '').toLowerCase().trim();
        const ranked = nodes.slice().sort((a, b) => categories.indexOf(category(a)) - categories.indexOf(category(b)));
        for (const item of ranked) {
            if (!matches(item, filter))
                continue;
            const assigned = current.agents.find(w => w.id === item.key)?.task ?? item.task;
            const group = taskPath(assigned);
            const title = group || (item.active ? 'Unassigned' : 'Recent runs');
            if (query && ![item.title, item.agent, item.model, title, item.tool, item.id, item.status, item.progress]
                .some(value => value?.toLowerCase().includes(query)))
                continue;
            const key = group ? `task:${assigned}` : title;
            if (!groups.has(key))
                groups.set(key, { title, items: [] });
            groups.get(key).items.push(item);
        }
        if (!groups.size)
            graph.append(node('p', 'muted', 'No agents match this filter.'));
        for (const group of groups.values()) {
            const branch = node('section', 'fleet-branch');
            const heading = node('div', 'fleet-label');
            const active = group.items.filter(item => item.status === 'running').length;
            heading.append(node('strong', '', group.title), node('span', 'meta', `${active}/${group.items.length} running`));
            branch.append(heading);
            const leaves = node('div', 'fleet-children');
            for (const item of group.items) {
                const card = agentCard(item);
                leaves.append(card);
                if (item.key === selected) {
                    leaves.append(detail);
                    drawDetail();
                }
            }
            branch.append(leaves);
            graph.append(branch);
        }
        if (previouslyFocused)
            graph.querySelector('.fleet-node[aria-pressed="true"]')?.focus({ preventScroll: true });
    }
    function update(session, runs, task) {
        if (current?.id !== session?.id) {
            toggle(false);
            selected = undefined;
            pending = undefined;
            last = undefined;
            filter = 'All';
            search.value = '';
            receipt.textContent = '';
            plan.replaceChildren();
        }
        current = session;
        team.update(session, runs);
        focus = task;
        if (!current)
            return;
        const key = JSON.stringify([runs, current.agents, current.tasks, current.title, current.managed, current.model, current.busy, current.waiting, current.questionCount]);
        if (last === key)
            return;
        last = key;
        nodes = [...runs];
        for (const agent of current.agents) {
            if (nodes.some(n => n.key === agent.id))
                continue;
            nodes.push({ key: agent.id, title: agent.title, tool: agent.tool, model: agent.model,
                id: agent.runId, status: 'running', active: true, displayOnly: true });
        }
        if (!current.managed)
            plan.replaceChildren();
        draw();
    }
    return { toggle, reply, update, reconnect, teamReply: team.reply };
};
Object.assign(window, { piFleet: createFleetComponent });

'use strict';
const createChildChatComponent = function piChildChat({ node, button, send }) {
    const panel = document.querySelector('#child-chat');
    const main = panel.parentElement;
    const parentChat = document.querySelector('#chat');
    const toolbar = node('div', 'toolbar');
    const heading = node('div', 'child-heading');
    const status = node('div', 'meta child-status');
    const messages = node('div', 'child-messages');
    const refresh = button('Refresh', 'Refresh subagent messages', request, 'secondary');
    toolbar.append(button('← Parent chat', 'Return to the parent conversation', close, 'secondary'), refresh);
    panel.append(toolbar, heading, status, messages);
    let parent, child, serial = 0, pending, dirty = false, scroll = 0;
    function close() {
        if (!child)
            return;
        child = undefined;
        parent = undefined;
        pending = undefined;
        dirty = false;
        panel.hidden = true;
        main.classList.remove('reading-child');
        parentChat.scrollTop = scroll;
        messages.replaceChildren();
    }
    function request() {
        if (!child || pending)
            return;
        dirty = false;
        pending = `chat-${++serial}`;
        refresh.disabled = true;
        status.textContent = 'Reading messages…';
        send('fleet', { action: 'chat', key: child.key, request: pending });
    }
    function title(model) {
        heading.replaceChildren(node('strong', '', child.title), node('span', 'meta', [model || child.model, child.status, child.tool, 'Read-only'].filter(Boolean).join(' · ')));
    }
    function open(session, item) {
        if (!session?.managed || !item)
            return;
        if (!child)
            scroll = parentChat.scrollTop;
        parent = session.id;
        child = item;
        pending = undefined;
        panel.hidden = false;
        main.classList.add('reading-child');
        messages.replaceChildren();
        title();
        request();
    }
    function render(chat) {
        const nearEnd = !messages.childElementCount || messages.scrollHeight - messages.scrollTop - messages.clientHeight < 60;
        const top = messages.scrollTop;
        const fragment = document.createDocumentFragment();
        const labels = { task: 'Task', user: 'Instruction', assistant: child.title, final: 'Final response' };
        for (const msg of chat.messages) {
            if (msg.role === 'tool') {
                const tool = node('details', 'child-tool');
                tool.append(node('summary', msg.failed ? 'error' : '', msg.name || 'Tool output'), node('pre', '', msg.text));
                fragment.append(tool);
                continue;
            }
            const block = node('div', msg.role === 'user' || msg.role === 'task' ? 'message user' : 'message assistant');
            const body = node('div', 'body');
            if (window.piMarkdown)
                window.piMarkdown(body, msg.text);
            else
                body.textContent = msg.text;
            block.append(node('div', 'caption', labels[msg.role]), body);
            fragment.append(block);
        }
        if (!chat.messages.length)
            fragment.append(node('p', 'muted', child.active ? 'No messages recorded yet. Waiting for the agent.' : 'No retained messages for this agent.'));
        messages.replaceChildren(fragment);
        messages.scrollTop = nearEnd ? messages.scrollHeight : top;
        status.textContent = chat.truncated ? 'Partial history · Some content was truncated by Pi.' :
            'Recent messages · Up to 200 entries. Use Fleet → Steer to send instructions.';
        if (chat.tail)
            status.textContent = 'Terminal bridge · Transcript tail (up to 80 lines)';
        title(chat.model);
    }
    function reply(data) {
        if (!child || data.id !== parent || data.request !== pending)
            return;
        pending = undefined;
        refresh.disabled = false;
        if (data.chat)
            render(data.chat);
        else
            status.textContent = data.error || 'Chat unavailable. Try Refresh.';
        if (dirty && !data.error)
            request();
    }
    function update(session, runs) {
        if (!child)
            return;
        if (session?.id !== parent || !session.managed)
            return close();
        const latest = runs.find(r => r.key === child.key);
        if (!latest || latest.id !== child.id || latest.started !== child.started || latest.inspectId !== child.inspectId) {
            pending = undefined;
            dirty = false;
            refresh.disabled = true;
            status.textContent = 'Run no longer available. Showing the last snapshot.';
            return;
        }
        const changed = latest.status !== child.status || latest.revision !== child.revision || latest.tool !== child.tool;
        child = latest;
        if (changed) {
            title();
            if (pending)
                dirty = true;
            else
                request();
        }
    }
    return { open, close, reply, update };
};
Object.assign(window, { piChildChat: createChildChatComponent });

'use strict';
const createComposerComponent = function piComposer({ node, button, input, menu }) {
    let commands = [], matches = [], selected = 0, selectedId, dismissed = false;
    const histories = new Map();
    let cursor = 0, unfinished = '';
    function hide() {
        menu.hidden = true;
        menu.replaceChildren();
        input.setAttribute('aria-expanded', 'false');
        input.removeAttribute('aria-activedescendant');
    }
    function highlight() {
        const rows = [...menu.querySelectorAll('.command-row')];
        for (const [i, row] of rows.entries())
            row.setAttribute('aria-selected', String(i === selected));
        const row = rows[selected];
        if (row) {
            input.setAttribute('aria-activedescendant', row.id);
            row.scrollIntoView?.({ block: 'nearest' });
        }
    }
    function insert(value) {
        input.value = value;
        input.oninput();
        input.focus();
        input.setSelectionRange?.(value.length, value.length);
    }
    function choose(cmd) {
        if (!cmd)
            return;
        if (cmd.source === 'terminal') {
            const hint = `/${cmd.name} requires the Pi terminal. Nothing was sent.`;
            menu.replaceChildren(node('p', 'muted', hint));
            matches = [];
            return;
        }
        insert(`/${cmd.name} `);
    }
    function suggest() {
        const text = input.value;
        if (dismissed || !/^\/[^\s]*$/.test(text))
            return hide();
        const q = text.slice(1).toLowerCase();
        const score = cmd => {
            const name = cmd.name.toLowerCase();
            if (name === q)
                return 0;
            if (name.startsWith(q))
                return 1;
            if (name.includes(q))
                return 2;
            if (cmd.description?.toLowerCase().includes(q))
                return 3;
            return 4;
        };
        matches = commands.filter(c => score(c) < 4).sort((a, b) => score(a) - score(b));
        selected = 0;
        menu.hidden = false;
        input.setAttribute('aria-expanded', 'true');
        menu.replaceChildren();
        if (!matches.length) {
            menu.append(node('p', 'muted', 'No matching commands. Resume a session for extensions and skills.'));
            return;
        }
        for (const [i, cmd] of matches.entries()) {
            const row = button('', cmd.description || cmd.name, () => choose(cmd), 'command-row');
            row.id = `pi-completion-${i}`;
            row.setAttribute('role', 'option');
            row.append(node('strong', 'ell', `/${cmd.name}`), node('span', 'command-type', cmd.source), node('span', 'meta ell', cmd.description));
            row.onmousedown = e => e.preventDefault();
            menu.append(row);
        }
        menu.scrollTop = 0;
        highlight();
    }
    function update(id, items, switched) {
        if (switched || id !== selectedId) {
            selectedId = id;
            dismissed = true;
            cursor = 0;
            hide();
        }
        if (!menu.hidden && JSON.stringify(commands) !== JSON.stringify(items)) {
            commands = items;
            suggest();
        }
        else
            commands = items;
    }
    function remember(id, text) {
        if (!text || text.startsWith('!'))
            return;
        const history = histories.get(id) || [];
        if (history[0] !== text)
            history.unshift(text);
        histories.set(id, history.slice(0, 40));
        if (selectedId === id)
            cursor = 0;
    }
    function key(e) {
        if (e.isComposing || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey)
            return false;
        if (menu.hidden) {
            const history = histories.get(selectedId) || [];
            if (!history.length || !['ArrowUp', 'ArrowDown'].includes(e.key) || (!cursor && (input.value || e.key === 'ArrowDown')))
                return false;
            if (!cursor)
                unfinished = input.value;
            const next = Math.max(0, Math.min(history.length, cursor + (e.key === 'ArrowUp' ? 1 : -1)));
            insert(next ? history[next - 1] : unfinished);
            cursor = next;
            hide();
        }
        else {
            if (e.key === 'Escape') {
                dismissed = true;
                hide();
            }
            else if (['ArrowDown', 'ArrowUp'].includes(e.key) && matches.length) {
                selected = (selected + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
                highlight();
            }
            else if (e.key === 'Tab' || e.key === 'Enter') {
                const cmd = matches[selected];
                if (e.key === 'Enter' && cmd && input.value === `/${cmd.name}` && cmd.source !== 'terminal') {
                    hide();
                    return false;
                }
                choose(cmd);
            }
            else
                return false;
        }
        e.preventDefault();
        return true;
    }
    document.addEventListener('pointerdown', e => {
        if (e.target !== input && !menu.contains(e.target))
            hide();
    });
    return { key, update, insert, hide, remember, change() {
            cursor = 0;
            dismissed = false;
            suggest();
        } };
};
Object.assign(window, { piComposer: createComposerComponent });

'use strict';
const createWidgetsComponent = function piWidgets({ node, button, send, openChat, openFleet, useSkill }) {
    const body = document.querySelector('#widget-body');
    const refresh = document.querySelector('#widget-refresh');
    const blocks = new Map();
    let last, previous, query = '';
    function close() { document.body.classList.remove('show-widgets'); }
    function show(key) {
        document.body.classList.add('show-widgets');
        const block = blocks.get(key);
        if (block) {
            block.open = true;
            block.scrollIntoView?.({ block: 'nearest' });
        }
    }
    document.querySelector('#widget-close').onclick = close;
    refresh.onclick = () => send('runtime');
    document.addEventListener('keydown', e => { if (e.key === 'Escape')
        close(); });
    function section(key, title, count) {
        let details = blocks.get(key);
        if (!details) {
            details = node('details', 'widget');
            details.id = `widget-${key}`;
            details.open = true;
            blocks.set(key, details);
            body.append(details);
        }
        const summary = node('summary');
        summary.append(node('strong', '', title), node('span', 'widget-total', count));
        const list = node('div', 'widget-list');
        details.replaceChildren(summary, list);
        return list;
    }
    function tokens(n) {
        if (n < 1000)
            return String(n);
        if (n < 10000)
            return `${(n / 1000).toFixed(1)}k`;
        if (n < 1000000)
            return `${Math.round(n / 1000)}k`;
        return `${(n / 1000000).toFixed(n < 10000000 ? 1 : 0)}M`;
    }
    function usage(data) {
        const list = section('usage', 'Usage', '');
        const line = node('div', 'usage-line');
        const add = (value, title) => {
            if (line.childElementCount)
                line.append(document.createTextNode(' '));
            const part = node('span', 'usage-part', value);
            part.title = title;
            line.append(part);
        };
        const fields = [['input', '↑', 'Input'], ['output', '↓', 'Output'], ['cacheRead', 'R', 'Cache read'], ['cacheWrite', 'W', 'Cache write']];
        for (const [key, mark, label] of fields) {
            if (data[key] > 0)
                add(`${mark}${tokens(data[key])}`, `${label}: ${data[key].toLocaleString('en-US')} tokens`);
        }
        if (Number.isFinite(data.hit) && (data.cacheRead || data.cacheWrite)) {
            add(`CH${data.hit.toFixed(1)}%`, 'Cache hit rate for the latest assistant prompt');
        }
        if (data.codex) {
            const available = Number.isFinite(data.remaining) && Date.now() < data.expires;
            const value = available ? `${data.remaining}%` : '—';
            add(`7d left: ${value}`, available ? `Weekly limit resets ${new Date(data.expires).toLocaleString('en-US')}` : 'Weekly quota unavailable');
        }
        if (data.contextWindow) {
            const used = Number.isFinite(data.contextPercent) ? data.contextPercent.toFixed(1) : '?';
            add(`${used}%/${tokens(data.contextWindow)}`, `Context used / ${data.contextWindow.toLocaleString('en-US')} tokens`);
        }
        list.append(line.childElementCount ? line : node('p', 'muted', 'No usage reported yet.'));
    }
    function mcpSummary(mcp) {
        const rows = Object.entries(mcp || {}).flatMap(([source, servers]) => (servers || []).map(server => ({ ...server, source })));
        const online = rows.filter(s => s.status === 'connected').length;
        const partial = rows.some(s => ['configured', 'unknown'].includes(s.status));
        const label = partial ? `${rows.length} listed` : `${online}/${rows.length} connected`;
        return { rows, online, partial, label };
    }
    function servers(mcp, connected, container) {
        const { rows, partial, label } = mcpSummary(mcp);
        const list = container || section('mcp', 'MCP', connected ? label : 'Offline');
        if (container && rows.length)
            list.append(node('div', 'current-status', label));
        if (!rows.length) {
            let empty = 'Resume a session to see MCP connections.';
            if (connected)
                empty = Object.keys(mcp).length ? 'No servers configured.' : 'No status reported yet.';
            list.append(node('p', 'muted', empty));
        }
        if (partial)
            list.append(node('p', 'muted', 'Configured servers are listed before Pi reports a live connection.'));
        rows.sort((a, b) => Number(b.status === 'connected') - Number(a.status === 'connected') || a.name.localeCompare(b.name));
        for (const server of rows) {
            const row = node('div', 'mcp-server');
            const name = node('strong', 'ell', server.name);
            name.title = server.name;
            const status = node('span', 'server-state', server.status);
            if (server.status === 'connected')
                status.classList.add('live');
            if (['failed', 'needs-auth', 'blocked'].includes(server.status))
                status.classList.add('error');
            const count = Number.isSafeInteger(server.toolCount) ? ` · ${server.toolCount} tools` : '';
            row.append(name, status, node('div', 'meta', `${server.source}${count}`));
            list.append(row);
        }
    }
    function workers(current, runs) {
        const agents = current?.agents || [];
        const box = section('agents', 'Subagents', `${agents.length} active`);
        if (!agents.length)
            box.append(node('p', 'muted', 'No active subagents.'));
        for (const agent of agents) {
            const task = current.tasks.find(t => t.id === agent.task);
            const run = runs.find(r => r.key === agent.id);
            const chat = current.managed && (run?.single || run?.inspectId);
            const row = button('', chat ? 'Open subagent chat' : 'View in Fleet', () => {
                close();
                if (chat)
                    openChat(run);
                else
                    openFleet();
            }, 'widget-row');
            row.append(node('strong', '', agent.title), node('span', 'meta', task?.title || 'Unassigned'), node('span', 'meta', [agent.model || run?.model, agent.tool || run?.tool || 'Running'].filter(Boolean).join(' · ')));
            if (run?.progress)
                row.append(node('span', 'meta', run.progress));
            box.append(row);
        }
        if (current)
            box.append(button('Open Fleet', 'Manage subagents', () => { close(); openFleet(); }, 'link'));
    }
    function skillList(items, connected, error) {
        const list = section('skills', 'Skills', String(items.length));
        if (!items.length) {
            list.append(node('p', 'muted', error || (connected ? 'No skill commands reported.' : 'Resume a session to see skills.')));
            return;
        }
        const search = node('input');
        search.type = 'search';
        search.placeholder = 'Filter skills';
        search.setAttribute('aria-label', 'Filter skills');
        search.value = query;
        const rows = node('div', 'skill-list');
        function filter() {
            query = search.value;
            const q = query.toLowerCase().trim();
            rows.replaceChildren();
            for (const skill of items) {
                if (!`${skill.name} ${skill.description}`.toLowerCase().includes(q))
                    continue;
                const row = button('', `Insert /${skill.name} · ${skill.description}`, () => {
                    close();
                    useSkill(skill.name);
                }, 'widget-row');
                row.append(node('strong', '', skill.name.replace(/^skill:/, '')), node('span', 'meta', skill.description));
                rows.append(row);
            }
            if (!rows.childElementCount)
                rows.append(node('p', 'muted', 'No matches.'));
        }
        search.oninput = filter;
        list.append(search, rows);
        filter();
    }
    function update(current, state) {
        const items = (state.commands || []).filter(c => c.source === 'skill');
        const runs = state.fleet || [];
        const mcp = current?.managed ? state.mcp || {} : {};
        const keys = [JSON.stringify([current?.managed, mcp]), JSON.stringify([current?.agents, current?.tasks, current?.managed, runs]),
            JSON.stringify([items, state.catalogError, current?.managed]), JSON.stringify(state.usage || {})];
        if (previous !== current?.id) {
            query = '';
            last = undefined;
            close();
            previous = current?.id;
        }
        refresh.disabled = !current?.managed;
        if (keys[3] !== last?.[3])
            usage(state.usage || {});
        if (keys[0] !== last?.[0])
            servers(mcp, current?.managed);
        if (keys[1] !== last?.[1])
            workers(current, runs);
        if (keys[2] !== last?.[2])
            skillList(items, current?.managed, state.catalogError);
        last = keys;
    }
    return { show, close, update, mcpSummary, servers };
};
Object.assign(window, { piWidgets: createWidgetsComponent });

'use strict';
(() => {
    const $ = ((id) => document.getElementById(id));
    const key = `desk.workspace.${document.body.dataset.instance}`;
    let board = $('board');
    let wantArtifacts = location.hash === '#artifacts';
    function artifacts() {
        if (!selected)
            return;
        const loaded = board.hasAttribute('src');
        wantArtifacts = true;
        modeSwitch('fleet');
        if (loaded) {
            toFleet({ id: selected, artifacts: true });
            if (latest?.id === selected)
                wantArtifacts = false;
        }
    }
    window.addEventListener('hashchange', () => { if (location.hash === '#artifacts')
        artifacts(); });
    const dialogs = new Map();
    const layouts = ['chat', 'fleet'];
    let ticket, channel, receive, selected;
    let retry, toastTimer, connection, liveDialog;
    function remember(value) {
        ticket = value;
        try {
            if (value)
                sessionStorage.setItem(key, value);
            else
                sessionStorage.removeItem(key);
        }
        catch { }
    }
    function notify(text) {
        $('toast').textContent = text;
        $('toast').hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { $('toast').hidden = true; }, 6500);
    }
    function request(url, body, secret = ticket, signal) {
        return fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(body), credentials: 'omit', cache: 'no-store', redirect: 'error', signal });
    }
    async function invoke(action, message, session) {
        if (!channel)
            throw new Error('Not connected. Check Pi before retrying.');
        const active = channel;
        const response = await request('/workspace', { channel, action, message, session });
        if (response.status === 401) {
            lock('Session expired. Enter the key again.');
            throw new Error('Session expired.');
        }
        const result = await response.json();
        if (!response.ok || active !== channel)
            throw new Error(result.error || 'Connection changed.');
        return result.data;
    }
    function modeSwitch(next) {
        if (document.body.dataset.layout === next)
            return;
        if (next === 'fleet' && !selected) {
            notify('Select a session first.');
            return;
        }
        if (next === 'fleet') {
            const chat = $('chat');
            if (chat.scrollHeight - chat.scrollTop - chat.clientHeight > 50)
                chat.dataset.reading = 'true';
            else
                delete chat.dataset.reading;
        }
        document.body.dataset.layout = next;
        board.hidden = next === 'chat';
        if (!board.hidden && !board.hasAttribute('src'))
            board.src = '/board';
        else if (!board.hidden) {
            toFleet({ id: selected, reveal: true });
            if (latest)
                sendPreview(latest);
        }
        else {
            const chat = $('chat');
            if (!chat.dataset.reading)
                chat.scrollTop = chat.scrollHeight;
        }
        for (const name of layouts)
            $(`tab-${name}`).setAttribute('aria-pressed', String(name === next));
        document.body.classList.remove('show-sessions', 'show-widgets');
        window.dispatchEvent(new Event('resize'));
    }
    function send(message) {
        if (message.type === 'ready' && !channel)
            return;
        if (message.type === 'artifacts')
            return artifacts();
        if (message.type === 'graph')
            return modeSwitch('fleet');
        if (message.type === 'select')
            document.body.classList.remove('show-sessions');
        void invoke('chat', message).catch(e => {
            notify(e.message);
            if (message.type === 'send')
                receive({ failed: message.id });
            if (message.type === 'team' || message.type === 'fleet') {
                receive({ [`${message.type}Reply`]: true, id: message.id, request: message.request,
                    error: 'No acknowledgement. Check Pi before retrying.' });
            }
        });
    }
    let latest;
    function toFleet(event) {
        if (event.id !== selected || !board.contentWindow || !board.hasAttribute('src'))
            return;
        board.contentWindow.postMessage({ fleetEvent: event }, location.origin);
    }
    function sendPreview(frame) {
        latest = frame;
        if (!board.hidden)
            toFleet({ id: frame.id, preview: frame });
    }
    window.piDesk = { send, preview: sendPreview, listen: fn => { receive = fn; } };
    window.addEventListener('message', async (event) => {
        if (event.origin !== location.origin || event.source !== board.contentWindow)
            return;
        if (event.data?.connectArtifacts && event.data.id === selected && !board.hidden) {
            send({ type: 'resume', id: selected });
            return;
        }
        const frame = event.data?.board;
        if (!frame || !Number.isSafeInteger(frame.seq))
            return;
        const session = selected;
        const reply = { seq: frame.seq };
        try {
            reply.data = await invoke('board', frame, session);
        }
        catch (e) {
            reply.error = e.message;
        }
        if (session === selected && event.source === board.contentWindow) {
            board.contentWindow.postMessage(reply, location.origin);
            if (frame.action === 'state' && !reply.error) {
                if (latest?.id === session)
                    sendPreview(latest);
                if (wantArtifacts)
                    toFleet({ id: session, artifacts: true });
                wantArtifacts = false;
            }
        }
    });
    const button = (label, fn) => {
        const node = document.createElement('button');
        node.textContent = label;
        node.type = 'button';
        node.onclick = fn;
        return node;
    };
    function promptNext() {
        if (liveDialog || !dialogs.size)
            return;
        const d = dialogs.values().next().value;
        liveDialog = d.requestId;
        const box = $('modal'), body = $('modal-body'), actions = $('modal-actions');
        $('modal-title').textContent = d.title;
        body.textContent = d.description || '';
        const answer = value => {
            if (liveDialog !== d.requestId)
                return;
            for (const btn of box.querySelectorAll('button'))
                btn.disabled = true;
            void invoke('dialog', { requestId: d.requestId, value }).catch(e => {
                notify(e.message);
                for (const btn of box.querySelectorAll('button'))
                    btn.disabled = false;
            });
        };
        const cancel = button('Cancel', () => answer(null));
        cancel.className = 'secondary';
        actions.replaceChildren(cancel);
        box.oncancel = e => { e.preventDefault(); answer(null); };
        let focus = cancel;
        if (d.kind === 'confirm')
            actions.append(button(d.action, () => answer(true)));
        if (d.kind === 'input') {
            const field = document.createElement('textarea');
            field.rows = 4;
            field.value = d.value || '';
            field.placeholder = d.placeholder || '';
            body.append(field);
            focus = field;
            actions.append(button('Submit', () => answer(field.value)));
        }
        if (d.kind === 'pick') {
            const filter = document.createElement('input');
            filter.type = 'search';
            filter.placeholder = 'Filter options';
            const list = document.createElement('div');
            list.className = 'options';
            d.items.forEach((value, i) => { list.append(button(value, () => answer(i))); });
            filter.oninput = () => { for (const option of list.querySelectorAll('button'))
                option.hidden = !option.textContent.toLowerCase().includes(filter.value.toLowerCase()); };
            body.append(filter, list);
            focus = filter;
        }
        box.showModal();
        focus.focus();
    }
    function preview({ title, text }, url) {
        $('doc-title').textContent = title;
        const body = $('doc-body');
        body.replaceChildren();
        if (url) {
            const link = document.createElement('a');
            link.href = url;
            link.textContent = url;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            body.append(link);
        }
        else {
            if (/\.(md|markdown)$/i.test(title) && window.piMarkdown) {
                window.piMarkdown(body, text, target => send({ type: 'open', id: selected, target }));
            }
            else {
                const pre = document.createElement('pre');
                pre.textContent = text;
                body.append(pre);
            }
        }
        $('doc-copy').onclick = async () => {
            try {
                await navigator.clipboard.writeText(text || url);
                notify('Copied');
            }
            catch {
                notify('Select and copy the displayed text.');
            }
        };
        if (!$('document').open)
            $('document').showModal();
    }
    $('doc-close').onclick = () => $('document').close();
    function dispatch(data) {
        if (data.heartbeat)
            return;
        if (data.boardPatch || data.boardReset)
            return toFleet(data);
        if (data.connected) {
            channel = data.connected;
            $('host').textContent = data.host;
            $('transport').textContent = 'Live';
            document.body.classList.remove('locked');
            latest = undefined;
            if (board.hasAttribute('src'))
                toFleet({ id: selected, boardReset: true });
            receive({ streamReset: true });
            send({ type: 'ready' });
            return;
        }
        if (data.dialog) {
            dialogs.set(data.dialog.requestId, data.dialog);
            promptNext();
            return;
        }
        if (data.dismiss) {
            dialogs.delete(data.dismiss);
            if (liveDialog === data.dismiss) {
                liveDialog = undefined;
                $('modal').close();
                promptNext();
            }
            return;
        }
        if (data.notice)
            return notify(data.notice);
        if (data.clipboard) {
            const fallback = () => preview({ title: 'Last reply', text: data.clipboard });
            if (!navigator.clipboard)
                return fallback();
            void navigator.clipboard.writeText(data.clipboard).then(() => notify('Copied')).catch(fallback);
            return;
        }
        if (data.preview)
            return preview(data.preview);
        if (data.link)
            return preview({ title: 'Open external link' }, data.link);
        if (data.download) {
            const url = URL.createObjectURL(new Blob([data.download.text], { type: 'application/octet-stream' }));
            const a = document.createElement('a');
            a.href = url;
            a.download = data.download.name;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 2000);
            return;
        }
        if (data.openArtifacts && data.id === selected)
            return artifacts();
        if (data.openBoard)
            return modeSwitch('fleet');
        if (data.sessions && selected !== data.selected) {
            latest = undefined;
            if (selected)
                wantArtifacts = false;
            selected = data.selected;
            delete $('chat').dataset.reading;
            if (!$('document').hidden && $('document').open)
                $('document').close();
            if (!selected)
                modeSwitch('chat');
            if (board.hasAttribute('src')) {
                const next = board.cloneNode(false);
                next.removeAttribute('src');
                board.replaceWith(next);
                board = next;
            }
            if (!board.hidden)
                board.src = '/board';
        }
        receive(data);
    }
    function resetDialogs() {
        liveDialog = undefined;
        dialogs.clear();
        if ($('modal').open)
            $('modal').close();
    }
    function lock(message) {
        clearTimeout(retry);
        connection?.abort();
        channel = undefined;
        remember('');
        resetDialogs();
        if ($('document').open)
            $('document').close();
        if ($('new-session').open)
            $('new-session').close();
        board.removeAttribute('src');
        document.body.classList.add('locked');
        $('auth-error').textContent = message;
    }
    async function subscribe() {
        if (!ticket)
            return;
        const controller = new AbortController();
        connection = controller;
        try {
            const res = await request('/events', {}, ticket, controller.signal);
            if (res.status === 401 || res.status === 403)
                return lock('Session expired. Enter the key again.');
            if (res.status === 409)
                return lock('Workspace already open in another browser. Sign out there first.');
            if (!res.ok)
                throw new Error('Stream unavailable');
            const reader = res.body.getReader(), decoder = new TextDecoder();
            let buffer = '';
            for (;;) {
                const { value, done } = await reader.read();
                if (done || controller !== connection)
                    break;
                const frames = (buffer + decoder.decode(value, { stream: true })).split('\n');
                buffer = frames.pop();
                for (const frame of frames)
                    if (frame)
                        dispatch(JSON.parse(frame));
            }
        }
        catch (e) {
            if (!controller.signal.aborted)
                notify(`Connection interrupted: ${e.message}`);
        }
        finally {
            if (controller === connection && ticket) {
                controller.abort();
                channel = undefined;
                resetDialogs();
                $('transport').textContent = 'Reconnecting…';
                retry = setTimeout(subscribe, 1600);
            }
        }
    }
    $('access-form').onsubmit = async (e) => {
        e.preventDefault();
        const input = $('access-key'), secret = input.value.trim();
        input.value = '';
        if (!secret || input.disabled)
            return;
        input.disabled = true;
        try {
            const response = await request('/login', {}, secret);
            if (!response.ok)
                return lock('Invalid key. Use the one printed on the Pi host.');
            remember((await response.json()).ticket);
            void subscribe();
        }
        catch {
            lock('Cannot reach the workspace. Check the tunnel.');
        }
        finally {
            input.disabled = false;
        }
    };
    $('signout').onclick = async () => {
        const old = ticket;
        lock('');
        try {
            await request('/logout', {}, old);
        }
        finally {
            location.reload();
        }
    };
    for (const name of layouts)
        $(`tab-${name}`).onclick = () => modeSwitch(name);
    $('tab-outputs').onclick = () => {
        if (!selected)
            return notify('Select a session first.');
        send({ type: 'outputs', id: selected });
    };
    $('session-toggle').onclick = () => document.body.classList.toggle('show-sessions');
    modeSwitch('chat');
    try {
        ticket = sessionStorage.getItem(key);
    }
    catch { }
    if (ticket)
        void subscribe();
})();

'use strict';
const workspace = window.piDesk;
const showPending = window.piPending();
const $ = ((id) => document.getElementById(id));
const input = $('input');
const sidebar = document.body.classList.contains('sidebar');
function showChat(visible) {
    childChat.close();
    if (!visible) {
        setResource('');
        fleet.toggle(false);
    }
    if (!sidebar)
        return;
    document.body.classList.toggle('chat-mode', visible);
    if (visible)
        $('chat').scrollTop = $('chat').scrollHeight;
}
const drafts = new Map(), pending = new Set(), expanded = new Set();
const taskStates = { pending: 'Pending', start: 'Running', running: 'Running', complete: 'Done', completed: 'Done', skipped: 'Skipped', failed: 'Failed' };
let state, current, focusTask = '';
let lastNav, lastHead, lastChat, lastWork;
const send = (type, extra = {}) => workspace.send({ type, id: state?.selected, ...extra });
function node(tag, className, value) {
    const el = document.createElement(tag);
    if (className)
        el.className = className;
    if (value !== undefined)
        el.textContent = String(value);
    return el;
}
function button(label, title, action, style = 'quiet') {
    const el = node('button', style, label);
    el.title = title;
    el.setAttribute('aria-label', title);
    el.onclick = action;
    return el;
}
const composer = window.piComposer({ node, button, input, menu: $('completion') });
const childChat = window.piChildChat({ node, button, send });
const questions = window.piQuestions({ node, button, send });
const newSession = window.piNewSession({ node, send });
function openChat(item) {
    fleet.toggle(false);
    setResource('');
    childChat.open(current, item);
}
const fleet = window.piFleet({ node, button, send, openChat });
function openFleet() {
    childChat.close();
    setResource('');
    fleet.toggle(true);
}
const widgets = window.piWidgets({ node, button, send, openChat, openFleet, useSkill: name => {
        if (!current?.managed || pending.has(current.id))
            return;
        childChat.close();
        fleet.toggle(false);
        setResource('');
        const draft = input.value.replace(/^\/skill:[^\s]*\s*/, '');
        composer.insert(`/${name} ${draft}`);
        composer.hide();
    } });
function count(n) {
    const unit = n === 1 ? 'agent' : 'agents';
    const badge = node('span', 'agent-count', n ? `${n} ${unit}` : '');
    badge.hidden = !n;
    badge.title = `Active subagents: ${n}`;
    return badge;
}
function ordered(tasks, parent = '', depth = 0) {
    return tasks.filter(t => t.parent === parent).flatMap(t => [{ ...t, depth }, ...ordered(tasks, t.id, depth + 1)]);
}
function showTask(s, task) {
    const row = node('div', s === current && task.id === focusTask ? 'task selected' : 'task');
    const label = button('', task.title, () => {
        showChat(true);
        focusTask = task.id;
        if (s === current)
            draw();
        else
            send('select', { id: s.id, task: task.id });
    }, 'row');
    if (task.depth)
        label.append(node('span', 'indent', '　'.repeat(Math.min(task.depth, 8))));
    label.append(node('span', 'ell', task.title), node('span', 'task-state', taskStates[task.status] || task.status), count(task.count));
    row.append(label);
    if (s === current)
        row.append(button('+', 'Add subtask', () => send('add', { parent: task.id })));
    return row;
}
function sessionCard(s, search) {
    const card = node('article', s === current ? 'current' : '');
    const header = node('div', 'session');
    const open = expanded.has(s.id) || search;
    if (s.tasks.length) {
        const toggle = button(open ? '▾' : '▸', `Tasks: ${s.tasks.length}`, () => {
            if (expanded.has(s.id))
                expanded.delete(s.id);
            else
                expanded.add(s.id);
            drawNav();
        }, 'quiet session-toggle');
        toggle.setAttribute('aria-expanded', String(open));
        header.append(toggle);
    }
    const source = s.terminal ? 'Terminal' : 'History';
    const client = s.bridge ? 'Bridge' : 'RPC';
    const mode = s.managed ? client : source;
    const date = s.mtime ? new Date(s.mtime).toLocaleString('en-US') : '';
    const title = [s.title, s.cwd, [mode, s.busy ? 'Running' : '', date].filter(Boolean).join(' · ')].filter(Boolean).join('\n');
    const select = button('', title, () => {
        showChat(true);
        focusTask = '';
        if (s === current)
            draw();
        else
            send('select', { id: s.id });
    }, 'row');
    select.append(node('span', 'ell', s.title));
    if (s.questionCount || s.waiting) {
        const badge = node('span', 'inbox-jump', s.questionCount ? `Ask ${s.questionCount}` : 'Waiting');
        badge.title = 'Needs your attention';
        select.append(badge);
    }
    else if (s.busy && !s.agents.length)
        select.append(node('span', 'live', 'Running'));
    if (s.agents.length)
        select.append(count(s.agents.length));
    header.append(select);
    if (s.bgRunning)
        header.append(button(`BG ${s.bgRunning}`, 'Running background tasks', () => {
            if (s === current) {
                showChat(true);
                setResource('jobs');
            }
            else {
                pendingJobs = s.id;
                select.click();
            }
        }, 'bg-badge'));
    card.append(header);
    if (open)
        for (const task of ordered(s.tasks))
            card.append(showTask(s, task));
    return card;
}
let scope = 'All';
function drawNav() {
    const q = $('filter').value.toLowerCase().trim();
    const needsReply = s => s.questionCount || s.waiting;
    const scopes = {
        All: state.sessions,
        Active: state.sessions.filter(s => s.busy || s.agents.length || s.bgRunning || needsReply(s)),
        Waiting: state.sessions.filter(needsReply)
    };
    const filters = $('session-scopes');
    filters.replaceChildren();
    for (const [label, items] of Object.entries(scopes)) {
        const b = button(`${label} ${items.length}`, `Show ${label.toLowerCase()} sessions`, () => { scope = label; drawNav(); });
        b.setAttribute('aria-pressed', String(scope === label));
        if (label === 'Waiting' && items.length)
            b.classList.add('awaiting');
        filters.append(b);
    }
    const matches = scopes[scope].filter(s => [s.title, s.cwd, ...s.tasks.map(t => t.title), ...s.agents.map(w => w.title)]
        .some(name => name?.toLowerCase().includes(q)));
    const total = state.sessions.reduce((n, s) => n + s.agents.length, 0);
    $('stats').textContent = state.issue || `Sessions: ${state.sessions.length}   ·   Active subagents: ${total}`;
    $('sessions').replaceChildren(...matches.map(s => sessionCard(s, !!q)));
    if (!matches.length)
        $('sessions').append(node('p', 'muted', q ? 'No matches' : 'No sessions'));
}
function drawHead() {
    const head = $('head');
    head.replaceChildren();
    if (sidebar)
        head.append(button('←', 'All sessions', () => showChat(false)));
    if (!current) {
        head.append(node('strong', '', 'Start with + New session'));
        return;
    }
    const main = node('div', 'title');
    main.append(node('strong', 'ell', current.title), node('span', 'meta ell', [current.cwd, current.model].filter(Boolean).join(' · ')));
    main.title = current.cwd;
    head.append(main);
    if (!$('tab-fleet')) {
        head.append(button(`Fleet · ${current.agents.length}`, 'Open agent graph and launch a swarm', () => {
            childChat.close();
            setResource('');
            fleet.toggle();
        }, 'secondary fleet-button'));
        head.append(button('Graph', 'Open Swarm Graph', () => send('graph'), 'secondary graph-button'));
    }
    head.append(button('Details', 'MCP, active agents and skills', () => widgets.show(), 'secondary details-button'));
    if (current.canFork) {
        const resume = button(current.terminal ? 'Connect' : 'Resume', current.terminal ? 'Connect to running Pi without closing the terminal' : 'Resume this session', () => send('resume'), 'primary');
        const fork = button('Fork', 'Continue in a new session', () => send('fork'), 'secondary');
        resume.disabled = fork.disabled = !!state.starting;
        head.append(resume, fork);
    }
    if (current.bridge)
        head.append(button('Disconnect', 'Leave Pi running in the terminal', () => send('disconnect'), 'secondary'));
    else if (current.managed && !current.busy && !current.shell && !current.compacting)
        head.append(button('Close Pi', 'End the Pi process', () => send('close'), 'secondary'));
    head.append(button('+ Task', 'Add local task', () => send('add'), 'secondary'));
}
function agentRow(w, tasks) {
    const row = node('div', 'agent');
    const item = (state.fleet || []).find(n => n.key === w.id);
    const title = [w.title, w.tool].filter(Boolean).join(' · ');
    const name = current.managed && (item?.single || item?.inspectId) ?
        button(title, `Open chat · ${w.title}`, () => openChat(item), 'link ell agent-chat') :
        node('span', 'ell', title);
    name.title = [name.title, w.source, w.runId].filter(Boolean).join(' · ');
    const select = node('select');
    select.setAttribute('aria-label', `Task for ${w.title}`);
    for (const task of [{ id: '', title: 'Unassigned', depth: 0 }, ...tasks]) {
        const option = node('option', '', '　'.repeat(task.depth) + task.title);
        option.value = task.id;
        option.selected = task.id === w.task;
        select.append(option);
    }
    select.onchange = () => send('assign', { agent: w.id, task: select.value });
    row.append(name, select);
    return row;
}
let resource = '', pendingJobs, lastActivity;
const activityTab = () => resource === 'jobs' || resource === 'lens' || resource === 'mcp';
function reportCard(report) {
    const box = node('details', 'lens-report');
    box.append(node('summary', '', report.title || 'Pi Lens'), node('pre', '', report.text));
    return box;
}
function jobCard(job) {
    const box = node('details', 'job-card');
    const summary = node('summary');
    const status = node('span', 'job-state', job.status);
    if (job.status === 'running')
        status.classList.add('live');
    if (['failed', 'killed'].includes(job.status))
        status.classList.add('error');
    summary.append(status, node('strong', '', job.title));
    const parts = [job.id, job.agent ? 'agent' : 'shell'];
    if (job.pid)
        parts.push(`PID ${job.pid}`);
    if (Number.isInteger(job.exitCode))
        parts.push(`exit ${job.exitCode}`);
    if (job.startTime)
        parts.push(new Date(job.startTime).toLocaleString('en-US'));
    if (job.endTime && job.startTime)
        parts.push(`${((job.endTime - job.startTime) / 1000).toFixed(1)} s`);
    box.append(summary, node('div', 'meta', parts.join(' · ')));
    if (job.error)
        box.append(node('div', 'error', job.error));
    if (job.hasLog)
        box.append(button('Open log', 'Open task output in the editor', () => send('jobLog', { jobId: job.id }), 'link'));
    return box;
}
function drawActivity() {
    const box = $('resource-list');
    const top = box.scrollTop;
    if (resource === 'mcp') {
        box.replaceChildren();
        widgets.servers(current?.managed ? state.mcp || {} : {}, current?.managed, box);
        box.scrollTop = top;
        return;
    }
    const opened = new Set([...box.querySelectorAll('details')].filter(el => el.open).map(el => el.dataset.key));
    const jobs = resource === 'jobs';
    const items = (jobs ? state.jobs : state.reports) || [];
    const status = jobs ? state.bgStatus : state.lensStatus;
    const fragment = document.createDocumentFragment();
    if (status)
        fragment.append(node('div', 'current-status', status));
    if (!items.length)
        fragment.append(node('p', 'muted', jobs ?
            'No background tasks recorded in this session.' : 'No Pi Lens reports recorded in this session.'));
    for (const [index, item] of items.entries()) {
        const row = jobs ? jobCard(item) : reportCard(item);
        row.dataset.key = jobs ? item.id : `${items.length - index}:${item.title}`;
        row.open = opened.has(row.dataset.key);
        fragment.append(row);
    }
    box.replaceChildren(fragment);
    box.scrollTop = top;
}
function setResource(type) {
    resource = type;
    const list = $('resource-list');
    list.hidden = !type;
    list.replaceChildren();
    if (activityTab()) {
        drawActivity();
        if (type === 'mcp' && current?.managed)
            send('runtime');
    }
    else if (type) {
        list.append(node('p', 'muted', 'Loading…'));
        send(type);
    }
    drawResources();
}
function drawResources() {
    const box = $('resources');
    box.replaceChildren();
    if (!current)
        return;
    const jobs = state.jobs || [];
    const running = jobs.filter(j => j.status === 'running').length;
    const lens = state.lensStatus || state.reports?.length || 0;
    const { rows, online, partial } = widgets.mcpSummary(state.mcp);
    const count = partial ? `${rows.length} listed` : `${online}/${rows.length}`;
    const mcp = current.managed && rows.length ? `MCP · ${count}` : 'MCP';
    const tabs = [['files', 'Artifacts'], ['links', `Links · ${state.links}`],
        ['jobs', `BG tasks · ${running}/${jobs.length}`], ['lens', `Pi Lens · ${lens}`], ['mcp', mcp]];
    for (const [type, label] of tabs) {
        const active = type === resource;
        const toggle = button(label + (active ? ' ▴' : ' ▾'), label, () => setResource(active ? '' : type), 'link');
        toggle.dataset.kind = type;
        if (type === 'jobs')
            toggle.title = 'Background tasks: running / total';
        if (type === 'lens')
            toggle.title = 'Pi Lens: live status or recent report count';
        if (type === 'mcp')
            toggle.title = 'MCP servers and connection status';
        toggle.setAttribute('aria-controls', 'resource-list');
        toggle.setAttribute('aria-expanded', String(active));
        box.append(toggle);
    }
}
function showItems(data) {
    if (data.id !== current?.id || data.resourceList !== resource || data.version !== state.resourceVersion)
        return;
    const box = $('resource-list');
    if (resource === 'links') {
        window.piLinks(box, data.items, { node, button, open: target => send('open', { target }) });
        return;
    }
    const top = box.scrollTop;
    const fragment = document.createDocumentFragment();
    if (!data.items.length)
        fragment.append(node('p', 'muted', 'No local files available.'));
    for (const item of data.items) {
        const row = button('', item.target, () => {
            send('open', { target: item.target });
            setResource('');
        }, 'resource-item');
        row.append(node('strong', 'ell', item.label));
        if (item.label !== item.target)
            row.append(node('span', 'meta ell', item.target));
        fragment.append(row);
    }
    box.replaceChildren(fragment);
    box.scrollTop = top;
}
document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && resource)
        setResource('');
});
document.addEventListener('pointerdown', e => {
    if (resource && !e.target.closest('#resources, #resource-list'))
        setResource('');
});
function drawWork() {
    const work = $('work');
    work.replaceChildren();
    if (state.issue)
        work.append(node('p', 'error', state.issue));
    if (!current)
        return;
    const tasks = ordered(current.tasks);
    const task = tasks.find(t => t.id === focusTask);
    const group = new Set(task ? [task.id, ...ordered(tasks, task.id).map(t => t.id)] : []);
    if (task) {
        const row = node('div', 'toolbar');
        row.append(button('← All', 'Show all subagents', () => { focusTask = ''; draw(); }, 'link'), node('strong', 'ell', task.title), count(task.count));
        if (task.id.startsWith('local:')) {
            const next = { pending: 'Start', start: 'Complete', complete: 'Reopen' };
            row.append(button(next[task.status], 'Change status', () => send('cycle', { task: task.id }), 'secondary'));
        }
        else
            row.append(node('span', 'meta', `Pi · ${task.status}`));
        row.append(button('+', 'Add subtask', () => send('add', { parent: task.id })));
        work.append(row);
    }
    const shown = current.agents.filter(w => !task || group.has(w.task));
    if (shown.length) {
        work.append(node('div', 'caption', `Active subagents · ${shown.length}`));
        for (const w of shown)
            work.append(agentRow(w, tasks));
    }
    else if (task)
        work.append(node('p', 'muted', 'No active subagents here. Select All to assign one.'));
}
const openSummaries = new Set();
function showThinking(msg, index) {
    const box = node('div', 'thought');
    const caption = ['Thinking', msg.level, msg.tokens ? `${msg.tokens} tokens` : '',
        msg.durationMs ? `${(msg.durationMs / 1000).toFixed(1)} s` : ''].filter(Boolean).join(' · ');
    box.append(node('div', msg.running ? 'caption live' : 'caption', caption + (msg.running ? '…' : '')));
    if (!msg.text)
        return box;
    const summary = node('div', 'summary-text', msg.text);
    box.append(summary);
    if (!msg.running && (msg.text.length > 240 || msg.text.split('\n').length > 4)) {
        const toggle = button('', 'Expand or collapse Thinking', () => {
            if (openSummaries.has(index))
                openSummaries.delete(index);
            else
                openSummaries.add(index);
            update();
        }, 'link');
        function update() {
            const open = openSummaries.has(index);
            summary.classList.toggle('clamped', !open);
            toggle.setAttribute('aria-expanded', String(open));
            toggle.textContent = open ? 'Collapse' : 'Expand';
        }
        update();
        box.append(toggle);
        box.classList.add('clickable');
        box.onclick = event => {
            if (event.target.closest('button') || window.getSelection?.()?.toString())
                return;
            toggle.click();
        };
    }
    return box;
}
function showCompaction(msg, index) {
    let label = 'Context compacted';
    if (msg.running)
        label = 'Compacting context…';
    if (msg.aborted)
        label = 'Compaction cancelled';
    if (msg.failed)
        label = 'Compaction failed';
    const tokens = msg.tokens ? msg.tokens.toLocaleString('en-US') : '';
    const count = tokens && (msg.after == null ? `${tokens} tokens before` : `${tokens} → ~${msg.after.toLocaleString('en-US')} tokens`);
    const caption = [label, msg.reason, count].filter(Boolean).join(' · ');
    const box = node('div', 'thought compaction');
    if (msg.text) {
        const key = `compact:${current.id}:${msg.entryId || index}`;
        const details = node('details');
        details.open = openSummaries.has(key);
        details.ontoggle = () => {
            if (details.open)
                openSummaries.add(key);
            else
                openSummaries.delete(key);
        };
        details.append(node('summary', 'caption', caption), node('div', 'summary-text', msg.text));
        box.append(details);
    }
    else
        box.append(node('div', msg.running ? 'caption live' : 'caption', caption));
    return box;
}
const toolCards = new Map();
function showTool(msg, index) {
    const key = msg.callId || index;
    const before = toolCards.get(key);
    const data = JSON.stringify(msg);
    if (before?.data === data)
        return before.card;
    const card = window.piToolCard(msg, { node, button, send });
    toolCards.set(key, { data, card });
    return card;
}
document.addEventListener('keydown', e => {
    if (current && e.ctrlKey && !e.altKey && !e.metaKey && e.code === 'KeyO') {
        e.preventDefault();
        send('expandTools');
    }
});
function measureToolPreviews() {
    for (const card of $('chat').querySelectorAll('.tool-preview'))
        card.measurePreview?.();
}
if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(measureToolPreviews).observe($('chat'));
}
function drawChat(switched) {
    const chat = $('chat');
    const bottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 60;
    const previous = chat.scrollHeight;
    const top = chat.scrollTop;
    const before = Number(chat.dataset.size || 0);
    const fragment = document.createDocumentFragment();
    if (state.more)
        fragment.append(button('Show earlier messages', 'Load more', () => send('more'), 'link'));
    const messages = [...state.chat, ...(state.activity || [])];
    if (switched || toolCards.size > 2 * messages.length + 8)
        toolCards.clear();
    if (state.partial)
        messages.push({ role: 'assistant', text: state.partial, streaming: true });
    for (const [index, msg] of messages.entries()) {
        if (msg.role === 'background') {
            const job = state.jobs?.find(j => j.id === msg.job.id) || msg.job;
            fragment.append(jobCard(job));
            continue;
        }
        if (msg.role === 'lens') {
            fragment.append(reportCard(msg));
            continue;
        }
        if (msg.role === 'subagent') {
            const result = node('div', 'message subagent-output');
            result.append(node('div', 'caption', `${msg.title} · ${msg.status}`), node('pre', 'tool-output', msg.text));
            for (const output of msg.outputs || [])
                result.append(button('Open output', output.title, () => send('openOutput', { key: output.key }), 'link'));
            fragment.append(result);
            continue;
        }
        if (msg.role === 'compaction') {
            fragment.append(showCompaction(msg, (state.offset || 0) + index));
            continue;
        }
        if (msg.role === 'thinking') {
            fragment.append(showThinking(msg, (state.offset || 0) + index));
            continue;
        }
        if (msg.role === 'tool') {
            fragment.append(showTool(msg, index));
            continue;
        }
        const block = node('div', `message ${msg.role}`);
        if (msg.streaming)
            block.classList.add('streaming');
        const body = node('div', 'body');
        if (!msg.streaming && window.piMarkdown)
            window.piMarkdown(body, msg.text, target => send('open', { target }));
        else
            body.textContent = msg.text;
        block.append(node('div', 'caption', msg.role === 'user' ? 'You' : 'Pi'), body);
        fragment.append(block);
    }
    if (!messages.length && !state.research?.length && current) {
        const empty = node('div', 'message muted');
        empty.append(node('strong', '', current.managed ? 'Ready for your first message' : 'No messages yet.'));
        if (current.cwd)
            empty.append(node('p', '', `Working folder: ${current.cwd}`));
        fragment.append(empty);
    }
    chat.replaceChildren(fragment);
    drawResearch();
    measureToolPreviews();
    chat.dataset.size = String(state.chat.length);
    if (switched || bottom)
        chat.scrollTop = chat.scrollHeight;
    else if (state.chat.length > before + 1)
        chat.scrollTop = top + chat.scrollHeight - previous;
    else
        chat.scrollTop = top;
}
function drawResearch() {
    const chat = $('chat');
    const rows = chat.querySelectorAll('.research-live');
    for (const [index, item] of (state.research || []).entries()) {
        const row = rows[index] || node('div', 'message assistant research-live');
        if (!rows[index]) {
            row.append(node('div', 'caption'), node('div', 'body'));
            chat.append(row);
        }
        row.firstElementChild.textContent = item.label;
        row.lastElementChild.textContent = item.text;
    }
    for (let i = state.research?.length || 0; i < rows.length; i++)
        rows[i].remove();
}
function publishPreview() {
    if (!workspace.preview || !state?.selected)
        return;
    const activity = state.activity || [];
    const thinking = activity.find(item => item.role === 'thinking' && (item.running || item.text));
    const tools = activity.filter(item => item.role === 'tool' && !item.excluded && (item.preparing || item.running))
        .slice(-5).map(item => ({
        name: item.text || 'tool', preparing: !!item.preparing,
        input: ['bash', 'codemode', 'write', 'edit'].includes(item.text) ? item.source?.slice(-2000) || '' : '',
        output: item.output?.slice(-2000) || ''
    }));
    workspace.preview({ id: state.selected, research: state.research, text: state.partial?.slice(-8000) || '',
        summary: thinking?.text?.slice(-4000) || '', thinking: !!thinking?.running, tools });
}
function streamText(frame) {
    if (!state || frame.id !== state.selected)
        return;
    if (frame.offset !== (state.partial || '').length) {
        send('sync');
        return;
    }
    const chat = $('chat');
    const bottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 60;
    state.partial = (state.partial || '') + frame.delta;
    publishPreview();
    let body = chat.querySelector('.streaming .body');
    if (!body) {
        if (!state.chat.length && !state.activity?.length)
            chat.replaceChildren();
        const block = node('div', 'message assistant streaming');
        body = node('div', 'body');
        block.append(node('div', 'caption', 'Pi'), body);
        chat.append(block);
    }
    if (body.lastChild?.nodeType === 3)
        body.lastChild.appendData(frame.delta);
    else
        body.textContent = state.partial;
    lastChat = undefined;
    if (bottom)
        chat.scrollTop = chat.scrollHeight;
}
function drawReviewer() {
    const control = $('reviewer');
    const review = state.reviewer || {};
    const available = typeof review.enabled === 'boolean';
    const labels = { off: 'Off', ready: 'On', running: 'Running', error: 'Error', remote: 'Remote' };
    const label = review.pending ? 'Updating…' : (labels[review.state] || 'N/A');
    control.hidden = !current?.managed;
    control.disabled = !available || review.pending === true || !!current?.waiting;
    control.textContent = `Reviewer: ${label}`;
    control.dataset.state = review.state || 'unavailable';
    if (available)
        control.setAttribute('aria-pressed', String(review.enabled));
    else
        control.removeAttribute('aria-pressed');
    control.title = review.enabled ? 'Turn off AI permission review for this session. Keep normal permission prompts.' :
        'Turn on AI permission review for this session.';
    if (!available)
        control.title = 'Session reviewer is unavailable. Check /review status in Pi.';
    if (current?.waiting)
        control.title = 'Answer the pending dialog in Pi first.';
}
function draw(switched = false) {
    const navKey = JSON.stringify([state.sessions, state.selected, focusTask]);
    if (lastNav !== navKey) {
        lastNav = navKey;
        drawNav();
    }
    composer.update(current?.id, state.commands || [], switched);
    widgets.update(current, state);
    questions.update(current, state.questions || [], state.permission);
    showPending(current?.id, state.queue ?? (current?.queued ? { pending: true, count: 0, rows: [] } : undefined), state.permission, item => send('reviewShown', item));
    fleet.update(current, state.fleet || [], focusTask);
    childChat.update(current, state.fleet || []);
    const headKey = JSON.stringify([current?.id, current?.agents.length, current?.title, current?.busy, current?.shell, current?.compacting, current?.managed, current?.canFork, current?.terminal, current?.bridge, current?.model, state.starting, state.links, state.hasFiles]);
    if (lastHead !== headKey) {
        lastHead = headKey;
        drawHead();
        drawResources();
    }
    const activityKey = JSON.stringify([current?.id, current?.managed, state.jobs, state.reports, state.bgStatus, state.lensStatus, state.mcp]);
    if (lastActivity !== activityKey) {
        lastActivity = activityKey;
        drawResources();
        if (activityTab())
            drawActivity();
    }
    const workKey = JSON.stringify([current?.id, current?.managed, current?.tasks, current?.agents,
        state.fleet?.map(n => n.key), focusTask, state.issue]);
    if (lastWork !== workKey) {
        lastWork = workKey;
        drawWork();
    }
    const chatKey = JSON.stringify([state.chat, state.partial, state.activity, state.more, state.research]);
    if (switched || lastChat !== chatKey) {
        lastChat = chatKey;
        drawChat(switched);
    }
    $('new').disabled = !!state.starting;
    $('new').textContent = state.starting ? 'Starting…' : '+ New session';
    const live = (state.activity || []).some(item => item.role === 'thinking');
    let status = current?.terminal ? 'Connect to terminal Pi or send a message to attach.' : 'Send to resume this session.';
    if (state.watching)
        status = 'Live terminal output · Connect to send messages';
    if (current && state.attaching === current.id)
        status = 'Approve the connection in terminal Pi…';
    else if (current?.transferring)
        status = 'Transferring to terminal…';
    else if (current?.readOnly)
        status = 'Read-only · Session transferred to terminal.';
    else if (state.starting)
        status = 'Connecting to Pi…';
    else if (current?.managed) {
        status = 'Pi ready';
        if (current.busy)
            status = current.tools.join(', ') || (live ? 'Thinking…' : 'Pi is responding…');
        const draft = state.activity?.find(item => item.preparing);
        if (draft)
            status = `Preparing ${draft.text}…`;
        if (current.shell)
            status = 'Shell running…';
        if (current.compacting)
            status = 'Compacting context…';
        if (current.bridge) {
            if (current.queued && !state.queue?.rows?.length)
                status = 'Queued in Pi · text unavailable';
            if (current.waiting)
                status = 'Waiting for input in the terminal';
            if (current.questionCount)
                status = state.permission ? 'Review permission above' : 'Answer above or in the terminal';
            status = `Bridge · ${status}`;
        }
    }
    else if (current?.closed && !current.canFork)
        status = current.closed;
    $('status').textContent = status;
    $('status').title = status;
    $('model').textContent = current?.model || 'Model';
    $('model').title = 'Change model';
    $('thinking').textContent = current?.thinking ? `Thinking · ${current.thinking}` : 'Thinking';
    $('thinking').title = 'Thinking level';
    drawReviewer();
    $('model').disabled = $('thinking').disabled = !!(current?.busy || current?.shell || current?.compacting);
    document.querySelector('footer').hidden = !current;
    input.form.hidden = Boolean(current?.readOnly || current?.transferring || (!current?.managed && !current?.canFork));
    $('model').hidden = $('thinking').hidden = !current?.managed;
    $('stop').hidden = !current?.busy && !current?.shell;
    $('stop').textContent = current?.shell ? 'Stop shell' : 'Stop';
    updateSend();
}
const commandHint = node('small', 'command-hint');
commandHint.id = 'command-hint';
commandHint.hidden = true;
commandHint.setAttribute('role', 'status');
input.before(commandHint);
input.setAttribute('aria-describedby', commandHint.id);
function terminalHint() {
    const text = input.value.trimStart();
    if (text.startsWith('!') && (current?.bridge || (!current?.managed && current?.terminal)))
        return 'Use the connected Pi terminal for shell commands. Bridge does not run them.';
    const name = /^\/([^\s]+)/.exec(text)?.[1];
    if (name && state.commands?.some(cmd => cmd.name === name && cmd.source === 'terminal'))
        return `/${name} requires the Pi terminal. Nothing will be sent.`;
    return '';
}
function updateSend() {
    const shell = input.value.startsWith('!');
    const excluded = input.value.startsWith('!!');
    const hint = terminalHint();
    commandHint.textContent = hint;
    commandHint.hidden = !hint;
    $('send').disabled = !!hint || pending.has(state.selected) || !input.value.trim();
    $('send').textContent = current?.busy ? 'Steer' : 'Send';
    if (shell)
        $('send').textContent = excluded ? 'Run · no context' : 'Run shell';
    if (hint)
        $('send').textContent = 'Terminal only';
    input.classList.toggle('shell-input', shell);
}
workspace.listen(data => {
    if (data.streamReset) {
        fleet.reconnect();
        if (pending.size) {
            pending.clear();
            $('status').textContent = 'Connection restored. Check history before resending.';
        }
        return;
    }
    if (data.researchStream) {
        if (!state || state.selected !== data.id)
            return;
        state.research = data.research;
        const chat = $('chat');
        const follow = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 60;
        publishPreview();
        drawResearch();
        if (follow)
            chat.scrollTop = chat.scrollHeight;
        return;
    }
    if (data.stream) {
        streamText(data);
        return;
    }
    if (data.answerResult) {
        questions.result(data);
        return;
    }
    if (data.newSession) {
        newSession.receive(data);
        if (data.newSession === 'created' && current?.id === data.id) {
            $('filter').value = '';
            scope = 'All';
            focusTask = '';
            drawNav();
            $('sessions').scrollTop = 0;
            widgets.close();
            fleet.toggle(false);
            showChat(true);
            input.focus();
        }
        return;
    }
    if (data.prefill) {
        if (data.prefill === current?.id && (!input.value || (pending.has(current.id) && input.value.startsWith('/tree')))) {
            composer.insert(data.text);
            composer.hide();
        }
        return;
    }
    if (data.teamReply && typeof data.id === 'string' && typeof data.request === 'number') {
        fleet.teamReply({ id: data.id, request: data.request, error: typeof data.error === 'string' ? data.error : undefined, result: data.result });
        return;
    }
    if (data.fleetReply) {
        if (typeof data.request === 'string')
            childChat.reply(data);
        else
            fleet.reply(data);
        return;
    }
    if (data.resourceList) {
        showItems(data);
        return;
    }
    if (data.locked) {
        $('stats').textContent = 'History access was not granted';
        $('sessions').replaceChildren(button('Open history', 'Request access', () => send('ready'), 'secondary'));
        return;
    }
    if (data.started) {
        scope = 'All';
        lastNav = undefined;
        showChat(true);
        return;
    }
    if (data.sent || data.failed) {
        if (data.sent)
            composer.remember(data.sent, data.message);
        pending.delete(data.sent || data.failed);
        if (data.sent && drafts.get(data.sent) === data.message) {
            drafts.delete(data.sent);
            send('draft', { id: data.sent, present: false });
            if (state.selected === data.sent) {
                input.value = '';
                composer.hide();
            }
        }
        draw();
        return;
    }
    const host = document.getElementById('desk-host');
    if (host && data.host) {
        host.hidden = false;
        host.title = host.textContent = String(data.host);
    }
    const switched = state?.selected !== data.selected;
    const hadAgents = !!state?.sessions?.find(s => s.id === state.selected)?.agents.length;
    const firstView = !state?.selected;
    const refreshList = resource && state?.resourceVersion !== data.resourceVersion;
    state = data;
    current = state.sessions.find(s => s.id === state.selected);
    publishPreview();
    if (switched) {
        openSummaries.clear();
        if (resource)
            setResource('');
        input.value = drafts.get(state.selected) || '';
        if (!current?.tasks.some(t => t.id === focusTask))
            focusTask = '';
    }
    if (pendingJobs && pendingJobs === current?.id) {
        pendingJobs = undefined;
        setResource('jobs');
    }
    if (!switched && refreshList && ['links', 'files'].includes(resource))
        send(resource);
    if (!current)
        showChat(false);
    draw(switched);
    const active = current?.agents?.length || 0;
    const started = !switched && !hadAgents && active > 0;
    if (current && $('tab-fleet') && (data.revealFleet ||
        firstView ||
        (started && !input.value.trim() && !current.waiting && !current.questionCount))) {
        send('graph');
    }
});
$('new').onclick = () => send('new');
$('model').onclick = () => send('model');
$('thinking').onclick = () => send('thinking');
$('reviewer').onclick = () => {
    if ($('reviewer').disabled || !current?.managed)
        return;
    $('reviewer').disabled = true;
    send('reviewer', { enabled: !state.reviewer.enabled });
};
$('stop').onclick = () => send('stop');
$('filter').oninput = () => { if (state)
    drawNav(); };
input.oninput = () => {
    if (Boolean(drafts.get(state.selected)) !== Boolean(input.value))
        send('draft', { present: Boolean(input.value) });
    drafts.set(state.selected, input.value);
    updateSend();
    composer.change();
};
input.onkeydown = e => {
    if (composer.key(e))
        return;
    if (e.key === 'Escape' && (current?.busy || current?.shell)) {
        e.preventDefault();
        send('stop');
        return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        input.form.requestSubmit();
    }
};
input.form.onsubmit = e => {
    e.preventDefault();
    if (terminalHint() || current?.readOnly || current?.transferring || (!current?.managed && !current?.canFork) ||
        pending.has(current.id) || !input.value.trim())
        return;
    const tabs = new Map([['/links', 'links'], ['/bg', 'jobs'], ['/pi-lens', 'lens'], ['/mcp', 'mcp']]);
    const text = input.value.trim();
    const type = tabs.get(text);
    const local = ['/fleet', '/artifacts', '/skills', '/hotkeys'].includes(text);
    composer.hide();
    if (type || local) {
        input.value = '';
        drafts.delete(current.id);
        send('draft', { present: false });
        if (type)
            setResource(type);
        else if (text === '/artifacts')
            send('artifacts');
        else if (text === '/fleet')
            openFleet();
        else if (text === '/hotkeys') {
            setResource('');
            const box = $('resource-list');
            box.hidden = false;
            resource = 'hotkeys';
            box.append(node('pre', 'shortcut-help', '/  Commands    ↑ ↓  Select    Tab  Complete\nEnter  Send    Shift+Enter  New line\nEsc  Dismiss / stop    Ctrl+O  Expand tools\n!  Shell    !!  Shell without model context'));
        }
        else {
            widgets.show(text.slice(1));
            if (current.managed)
                send('runtime');
        }
        draw();
        return;
    }
    pending.add(current.id);
    $('send').disabled = true;
    send('send', { message: input.value });
};
send('ready');

}
})();
