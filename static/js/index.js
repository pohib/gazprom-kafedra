window.homepageCarousel = (payload = []) => {
    const items = Array.isArray(payload)
        ? payload
        : (Array.isArray(payload?.items) ? payload.items : []);

    return {
        items,
        active: 0,
        intervalId: null,
        pauseReasons: new Set(),
        visibilityHandler: null,
        motionQuery: null,
        motionHandler: null,

        init() {
            this.visibilityHandler = () => this.syncAutoSlide();
            document.addEventListener("visibilitychange", this.visibilityHandler);

            this.motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
            this.motionHandler = event => this.setPauseReason("reduced-motion", event.matches);
            if (this.motionQuery.matches) this.pauseReasons.add("reduced-motion");
            this.motionQuery.addEventListener?.("change", this.motionHandler);

            this.$nextTick(() => this.syncAutoSlide());
        },

        destroy() {
            this.stopAutoSlide();
            document.removeEventListener("visibilitychange", this.visibilityHandler);
            this.motionQuery?.removeEventListener?.("change", this.motionHandler);
        },

        goTo(index, restart = true) {
            if (!this.items.length) return;
            this.active = (index + this.items.length) % this.items.length;
            if (restart) this.syncAutoSlide();
        },

        previous() { this.goTo(this.active - 1); },
        next() { this.goTo(this.active + 1); },

        setPauseReason(reason, paused) {
            if (paused) this.pauseReasons.add(reason);
            else this.pauseReasons.delete(reason);
            this.syncAutoSlide();
        },

        syncAutoSlide() {
            this.stopAutoSlide();
            if (this.pauseReasons.size || document.hidden || this.items.length < 2) return;
            this.intervalId = window.setInterval(() => this.goTo(this.active + 1, false), 6500);
        },

        stopAutoSlide() {
            if (this.intervalId !== null) {
                window.clearInterval(this.intervalId);
                this.intervalId = null;
            }
        }
    };
};

    let currentImageIndex = 0;
    let lastPreviewTrigger = null;
    const images = document.querySelectorAll('.mobile-gallery img');
    const previewOverlay = document.getElementById('previewModal');
    const previewImage = document.getElementById('previewImage');
    const previewCloseButton = previewOverlay?.querySelector('[data-preview-close]');

    function openPreview(img) {
        if (!previewImage || !previewOverlay || !img) return;

        lastPreviewTrigger = img;
        currentImageIndex = Math.max(0, Array.from(images).indexOf(img));
        previewImage.src = img.currentSrc || img.src;
        previewImage.alt = img.alt || 'Предпросмотр изображения';
        previewOverlay.setAttribute('aria-hidden', 'false');
        previewOverlay.classList.remove('hidden');
        document.body.classList.add('no-scroll');
        document.addEventListener('keydown', keyHandler);
        document.getElementById('location-block')?.classList.add('hidden');
        document.getElementById('places-block')?.classList.add('hidden');
        previewCloseButton?.focus();
    }

    function closePreview() {
        if (!previewOverlay) return;
        previewOverlay.classList.add('hidden');
        previewOverlay.setAttribute('aria-hidden', 'true');
        document.removeEventListener('keydown', keyHandler);
        document.body.classList.remove('no-scroll');
        document.getElementById('location-block')?.classList.remove('hidden');
        document.getElementById('places-block')?.classList.remove('hidden');
        lastPreviewTrigger?.focus();
        lastPreviewTrigger = null;
    }

    function keyHandler(event) {
        if (!previewImage || !images.length) return;

        if (event.key === 'Escape') {
            event.preventDefault();
            closePreview();
        } else if (event.key === 'Tab') {
            event.preventDefault();
            previewCloseButton?.focus();
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            const direction = event.key === 'ArrowRight' ? 1 : -1;
            currentImageIndex = (currentImageIndex + direction + images.length) % images.length;
            const nextImage = images[currentImageIndex];
            previewImage.src = nextImage.currentSrc || nextImage.src;
            previewImage.alt = nextImage.alt || 'Предпросмотр изображения';
        }
    }

    images.forEach((image, index) => {
        image.addEventListener('click', () => openPreview(image));
        image.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                openPreview(image);
            }
        });
        image.setAttribute('role', 'button');
        image.setAttribute('tabindex', '0');
        image.setAttribute('aria-label', image.getAttribute('aria-label') || 'Открыть изображение ' + (index + 1));
    });

    previewOverlay?.addEventListener('click', event => {
        if (event.target === previewOverlay) closePreview();
    });
    previewCloseButton?.addEventListener('click', closePreview);
