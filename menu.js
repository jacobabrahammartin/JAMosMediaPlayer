const dockClamp = (v, min, max) => Math.min(max, Math.max(min, v));
//#endregion
//#region Shared dock boundary and gesture state machine
export class PeekMenu {
    panel;
    grip;
    surface;
    #state = 'open';
    #target = 'open';
    #transport = 'paused';
    #interaction = 'idle';
    #deadline;
    #gesture;
    #suppressUntil = 0;
    #height = 0;
    #minimum = 0;
    #lifetime = new AbortController();
    #observer;
    root;
    constructor(panel, grip, surface) {
        this.panel = panel;
        this.grip = grip;
        this.surface = surface;
        this.root = panel.closest('.player');
        const signal = this.#lifetime.signal;
        this.root.dataset.dockAnimation = typeof CSS.registerProperty === 'function' ? 'shared' : 'fallback';
        this.#observer = new ResizeObserver(() => this.#measure());
        this.#observer.observe(panel);
        this.#observer.observe(grip);
        this.#measure();
        this.open();
        grip.addEventListener('click', e => { (e.detail === 0 || performance.now() > this.#suppressUntil) && this.toggle(); }, { signal });
        [grip, surface].forEach((node, index) => {
            const source = index === 0 ? 'grip' : 'surface';
            node.addEventListener('pointerdown', e => this.#begin(e, source), { signal });
            node.addEventListener('pointermove', e => this.#move(e), { signal });
            node.addEventListener('pointerup', e => this.#end(e), { signal });
            node.addEventListener('pointercancel', e => this.#cancelGesture(e), { signal });
            node.addEventListener('lostpointercapture', e => this.#cancelGesture(e), { signal });
        });
        panel.addEventListener('focusin', e => { e.target !== grip && !this.#gesture && (this.open(), this.panel.querySelector(':focus-visible') && this.#clear()); }, { signal });
        panel.addEventListener('focusout', () => this.#arm(), { signal });
        panel.addEventListener('pointerenter', e => { e.pointerType === 'mouse' && this.#clear(); }, { signal });
        panel.addEventListener('pointerleave', () => this.#arm(), { signal });
        panel.addEventListener('pointerdown', () => { this.#interaction = 'engaged'; this.#clear(); }, { signal });
        ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(event => panel.addEventListener(event, () => { this.#interaction = 'idle'; this.#arm(); }, { signal }));
        surface.addEventListener('pointermove', e => { e.pointerType === 'mouse' && !this.#gesture && (this.#target === 'peek' ? this.open() : this.#arm()); }, { signal });
        document.addEventListener('keydown', e => { e.key === 'Escape' && !document.querySelector('dialog[open]') && this.peek(); }, { signal });
    }
    //#region Layout publication
    #measure() {
        const height = this.panel.getBoundingClientRect().height;
        const minimum = Math.min(height, this.grip.getBoundingClientRect().height);
        this.#height = height;
        this.#minimum = minimum;
        this.root.style.setProperty('--dock-height', `${height}px`);
        this.root.style.setProperty('--dock-peek', `${minimum}px`);
        this.#state === 'drag' && this.#setVisible(this.#visible());
    }
    #visible() { return dockClamp(this.root.getBoundingClientRect().bottom - this.panel.getBoundingClientRect().top, this.#minimum, this.#height); }
    #setVisible(visible) { this.root.style.setProperty('--dock-drag-visible', `${dockClamp(visible, this.#minimum, this.#height)}px`); }
    #publish(state) {
        this.#state = state;
        this.root.dataset.dockState = state;
        this.panel.dataset.state = state;
        this.grip.setAttribute('aria-expanded', String(state !== 'peek'));
        this.grip.setAttribute('aria-label', state === 'peek' ? 'Show playback controls' : 'Hide playback controls');
        this.panel.querySelector('.menu-body')?.toggleAttribute('inert', state === 'peek');
    }
    //#endregion
    //#region Transport and timing
    transport(state) { this.#transport = state === 'playing' ? 'playing' : 'paused'; this.open(); }
    #clear() { clearTimeout(this.#deadline); this.#deadline = undefined; }
    #arm() { this.#clear(); this.#transport === 'playing' && this.#state === 'open' && this.#interaction === 'idle' && !this.#gesture && !this.panel.querySelector(':focus-visible') && (this.#deadline = window.setTimeout(() => this.peek(), 2600)); }
    #settle(target) { this.#target = target; this.#gesture = undefined; this.#publish(target); this.#clear(); target === 'open' && this.#arm(); }
    open() { this.#settle('open'); }
    peek() { this.#settle('peek'); }
    toggle() { this.#target === 'peek' ? this.open() : this.peek(); }
    //#endregion
    //#region Pointer gestures
    #begin(e, source) {
        e.isPrimary && e.button === 0 && !this.#gesture && this.#capture(e, source);
    }
    #capture(e, source) {
        this.#clear();
        this.#gesture = { source, id: e.pointerId, x: e.clientX, y: e.clientY, start: this.#visible(), target: this.#target, started: performance.now(), phase: 'pending' };
        this.#setVisible(this.#gesture.start);
        this.#publish('drag');
        e.currentTarget.setPointerCapture(e.pointerId);
    }
    #move(e) {
        const g = this.#gesture;
        g?.id === e.pointerId && this.#track(g, e);
    }
    #track(g, e) {
        const dy = e.clientY - g.y, dx = e.clientX - g.x;
        const distance = Math.abs(dy);
        (g.phase === 'moving' || (distance > 5 && distance > Math.abs(dx) * 1.2)) && (g.phase = 'moving', this.#setVisible(g.start - dy), this.#publish('drag'));
    }
    #end(e) {
        const g = this.#gesture;
        g?.id === e.pointerId && this.#finish(g, e);
    }
    #finish(g, e) {
        this.#gesture = undefined;
        const dy = e.clientY - g.y, velocity = dy / Math.max(1, performance.now() - g.started);
        const visible = dockClamp(g.start - dy, this.#minimum, this.#height);
        const snap = Math.abs(velocity) > .32 && Math.abs(dy) > 12 ? (dy > 0 ? 'peek' : 'open') : Math.abs(dy) > 24 ? (dy > 0 ? 'peek' : 'open') : visible > (this.#height + this.#minimum) / 2 ? 'open' : 'peek';
        g.phase === 'moving' ? (this.#suppressUntil = performance.now() + 450, this.#settle(snap)) : g.source === 'surface' ? this.open() : this.#settle(g.target);
    }
    #cancelGesture(e) { const g = this.#gesture; g?.id === e.pointerId && (this.#suppressUntil = performance.now() + 450, this.#settle(g.target)); }
    //#endregion
    dispose() { this.#clear(); this.#observer.disconnect(); this.#lifetime.abort(); }
}
//#endregion
