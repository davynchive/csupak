(() => {
    const types = {
        success: { icon: "✓", duration: 4500 },
        error: { icon: "×", duration: 15000 },
        warning: { icon: "!", duration: 10000 },
        info: { icon: "i", duration: 6000 },
    };
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
    let stack;

    function placeStack() {
        const host = Array.from(document.querySelectorAll("dialog:modal")).at(-1) ?? document.body;
        if (stack.parentElement !== host) host.append(stack);
        if (stack.showPopover && !stack.matches(":popover-open")) stack.showPopover();
    }

    function changeStack(change) {
        const positions = new Map(Array.from(stack.children, item => [item, item.getBoundingClientRect().top]));
        change();
        for (const [item, before] of positions) {
            if (!item.isConnected) continue;
            for (const animation of item.getAnimations()) animation.cancel();
            const offset = before - item.getBoundingClientRect().top;
            if (offset && !reducedMotion.matches) {
                item.animate([{ transform: `translateY(${offset}px)` }, { transform: "translateY(0)" }], {
                    duration: 320, easing: "cubic-bezier(.22, 1, .36, 1)",
                });
            }
        }
    }

    window.showToast = function showToast(message, tone = "info") {
        if (!message) return;
        const type = Object.hasOwn(types, tone) ? tone : "info";
        const { icon, duration } = types[type];
        if (!stack) {
            stack = document.createElement("div");
            stack.id = "toast-stack";
            if (stack.showPopover) stack.setAttribute("popover", "manual");
            document.addEventListener("toggle", event => {
                if (event.target instanceof HTMLDialogElement && stack.childElementCount) placeStack();
            }, true);
            document.addEventListener("close", event => {
                if (event.target instanceof HTMLDialogElement && stack.childElementCount) placeStack();
            }, true);
        }
        placeStack();

        const item = document.createElement("div");
        const toast = document.createElement("div");
        toast.className = "app-toast";
        toast.dataset.tone = type;
        toast.dataset.state = "entering";
        const symbol = document.createElement("span");
        symbol.className = "app-toast-icon";
        symbol.setAttribute("aria-hidden", "true");
        symbol.textContent = icon;
        const text = document.createElement("p");
        text.setAttribute("role", type === "error" ? "alert" : "status");
        text.textContent = message;
        const close = document.createElement("button");
        close.type = "button";
        close.className = "app-toast-close";
        close.setAttribute("aria-label", "Dismiss notification");
        close.textContent = "×";
        const progress = document.createElement("span");
        progress.className = "app-toast-progress";
        progress.setAttribute("aria-hidden", "true");
        toast.append(symbol, text, close, progress);
        item.append(toast);

        let timer;
        let countdown;
        let previousFocus;
        let hovered = false;
        let ready = false;
        let closing = false;
        function remove() {
            if (!item.isConnected) return;
            changeStack(() => item.remove());
            if (!stack.childElementCount && stack.hidePopover) stack.hidePopover();
        }
        function dismiss() {
            if (closing) return;
            closing = true;
            clearTimeout(timer);
            countdown?.cancel();
            progress.hidden = true;
            if (toast.contains(document.activeElement) && previousFocus?.isConnected) previousFocus.focus();
            close.disabled = true;
            if (reducedMotion.matches || !ready) {
                remove();
                return;
            }
            toast.dataset.state = "leaving";
            const fallback = setTimeout(remove, 450);
            toast.addEventListener("transitionend", function onEnd(event) {
                if (event.target !== toast || event.propertyName !== "opacity") return;
                toast.removeEventListener("transitionend", onEnd);
                clearTimeout(fallback);
                remove();
            });
        }
        function updateTimer(focused) {
            if (!ready || closing) return;
            clearTimeout(timer);
            if (hovered || focused) {
                countdown.pause();
            } else {
                countdown.play();
                timer = setTimeout(dismiss, Math.max(0, duration - (countdown.currentTime ?? 0)));
            }
        }
        toast.addEventListener("pointerenter", () => { hovered = true; updateTimer(toast.contains(document.activeElement)); });
        toast.addEventListener("pointerleave", () => { hovered = false; updateTimer(toast.contains(document.activeElement)); });
        toast.addEventListener("focusin", event => { previousFocus = event.relatedTarget; updateTimer(true); });
        toast.addEventListener("focusout", event => updateTimer(toast.contains(event.relatedTarget)));
        close.addEventListener("click", dismiss);
        changeStack(() => stack.prepend(item));

        // The first frame commits the hidden style. Change it on the next frame.
        requestAnimationFrame(() => requestAnimationFrame(() => {
            if (closing) return;
            toast.dataset.state = "visible";
            countdown = progress.animate([{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }], { duration, fill: "both" });
            ready = true;
            updateTimer(toast.contains(document.activeElement));
        }));
    };
})();
