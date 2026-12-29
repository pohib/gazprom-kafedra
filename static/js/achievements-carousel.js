(() => {
    function imageSources(root) {
        return Array.from({ length: 7 }, (_, index) => root.dataset["image" + (index + 1)]).filter(Boolean);
    }
    function initCarousel(root) {
        if (root.dataset.initialized === "true") return;
        root.dataset.initialized = "true";
        const images = imageSources(root);
        const image = root.querySelector("[data-achievements-image]");
        const dots = [...root.querySelectorAll("[data-achievements-dot]")];
        if (!image || images.length === 0) return;
        let current = 0;
        const show = index => {
            current = (index + images.length) % images.length;
            image.src = images[current];
            image.alt = "Фотография студенческого достижения " + (current + 1);
            dots.forEach((dot, dotIndex) => dot.setAttribute("aria-pressed", String(dotIndex === current)));
        };
        root.querySelector("[data-achievements-prev]")?.addEventListener("click", () => show(current - 1));
        root.querySelector("[data-achievements-next]")?.addEventListener("click", () => show(current + 1));
        dots.forEach(dot => dot.addEventListener("click", () => show(Number(dot.dataset.achievementsDot))));
        root.addEventListener("keydown", event => {
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                event.preventDefault();
                show(current + (event.key === "ArrowRight" ? 1 : -1));
            }
        });
        show(0);
    }
    const init = () => document.querySelectorAll("[data-achievements-carousel]").forEach(initCarousel);
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
    else init();
})();