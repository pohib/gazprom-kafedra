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
        image.tabIndex = 0;
        image.setAttribute("role", "button");
        image.setAttribute("aria-label", "Открыть фотографию достижения в полном размере");
        let lightbox = null;
        const closeLightbox = () => {
            if (!lightbox) return;
            lightbox.remove();
            lightbox = null;
            image.focus();
        };
        const openLightbox = () => {
            if (lightbox) return;
            lightbox = document.createElement("div");
            lightbox.className = "achievement-photo-lightbox";
            lightbox.setAttribute("role", "dialog");
            lightbox.setAttribute("aria-modal", "true");
            lightbox.setAttribute("aria-label", "Фотография достижения");
            const fullImage = document.createElement("img");
            fullImage.src = image.currentSrc || image.src;
            fullImage.alt = image.alt;
            const close = document.createElement("button");
            close.type = "button";
            close.className = "achievement-photo-lightbox-close";
            close.setAttribute("aria-label", "Закрыть фотографию");
            close.textContent = "×";
            close.addEventListener("click", closeLightbox);
            lightbox.append(fullImage, close);
            lightbox.addEventListener("click", event => {
                if (event.target === lightbox) closeLightbox();
            });
            document.body.append(lightbox);
            close.focus();
        };
        image.addEventListener("click", openLightbox);
        image.addEventListener("keydown", event => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                openLightbox();
            }
        });
        document.addEventListener("keydown", event => {
            if (event.key === "Escape" && lightbox) closeLightbox();
        });
        let current = 0;
        const show = index => {
            current = (index + images.length) % images.length;
            image.src = images[current];
            image.alt = "Фотография студенческого достижения " + (current + 1);
            image.setAttribute("aria-label", "Открыть фотографию достижения " + (current + 1) + " в полном размере");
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