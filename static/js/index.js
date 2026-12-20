window.homepageCarousel = ({ items }) => ({
    items,
    active: 0,
    intervalId: null,
    pauseReasons: new Set(),

    init() {
        this.visibilityHandler = () => this.syncAutoSlide();
        this.motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
        this.motionHandler = event => this.setPauseReason('reduced-motion', event.matches);
        document.addEventListener('visibilitychange', this.visibilityHandler);
        this.motionQuery.addEventListener('change', this.motionHandler);
        this.setPauseReason('reduced-motion', this.motionQuery.matches);
        this.$nextTick(() => this.syncAutoSlide());
    },

    destroy() {
        this.stopAutoSlide();
        document.removeEventListener('visibilitychange', this.visibilityHandler);
        this.motionQuery?.removeEventListener('change', this.motionHandler);
    },

    prefersReducedMotion() {
        return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    },

    goTo(index, restart = true) {
        const slider = this.$refs.slider;
        if (!slider || !this.items.length) return;

        this.active = Math.max(0, Math.min(index, this.items.length - 1));
        slider.scrollTo({
            left: this.active * slider.clientWidth,
            behavior: this.prefersReducedMotion() ? 'auto' : 'smooth'
        });
        if (restart) this.syncAutoSlide();
    },

    previous() {
        this.goTo(Math.max(0, this.active - 1));
    },

    next() {
        this.goTo((this.active + 1) % this.items.length);
    },

    toggleRotation() {
        this.setPauseReason('manual', !this.pauseReasons.has('manual'));
    },

    onScroll() {
        const slider = this.$refs.slider;
        if (!slider || !slider.clientWidth) return;
        this.active = Math.max(0, Math.min(
            this.items.length - 1,
            Math.round(slider.scrollLeft / slider.clientWidth)
        ));
    },

    setPauseReason(reason, paused) {
        if (paused) this.pauseReasons.add(reason);
        else this.pauseReasons.delete(reason);
        this.syncAutoSlide();
    },

    syncAutoSlide() {
        this.stopAutoSlide();
        if (this.pauseReasons.size > 0 || document.hidden || this.items.length < 2) return;
        this.intervalId = window.setInterval(() => {
            this.goTo((this.active + 1) % this.items.length, false);
        }, 7000);
    },

    stopAutoSlide() {
        if (this.intervalId !== null) {
            window.clearInterval(this.intervalId);
            this.intervalId = null;
        }
    }
});

    let currentImageIndex = 0;
    const images = document.querySelectorAll('.mobile-gallery img');

    function openPreview(img) {
        const previewImage = document.getElementById('previewImage');
        const previewModal = document.getElementById('previewModal');
        if (!previewImage || !previewModal || !img) return;

        previewImage.src = img.src;
        currentImageIndex = Array.from(images).indexOf(img);
        previewModal.classList.remove('hidden');
        document.body.classList.add('no-scroll');
        document.addEventListener('keydown', keyHandler);
        document.getElementById('location-block')?.classList.add('hidden');
        document.getElementById('places-block')?.classList.add('hidden');
    }

    function closePreview() {
        document.getElementById('previewModal')?.classList.add('hidden');
        document.removeEventListener('keydown', keyHandler);
        document.body.classList.remove('no-scroll');
        document.getElementById('location-block')?.classList.remove('hidden');
        document.getElementById('places-block')?.classList.remove('hidden');
    }

    function keyHandler(event) {
        const previewImage = document.getElementById('previewImage');
        if (!previewImage || !images.length) return;

        if (event.key === 'Escape') {
            closePreview();
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            const direction = event.key === 'ArrowRight' ? 1 : -1;
            currentImageIndex = (currentImageIndex + direction + images.length) % images.length;
            previewImage.src = images[currentImageIndex].src;
        }
    }

    document.querySelectorAll("[data-preview-image]").forEach(image => {
    image.addEventListener("click", () => openPreview(image));
});
const previewOverlay = document.getElementById("previewModal");
previewOverlay?.addEventListener("click", event => {
    if (event.target === previewOverlay) closePreview();
});
previewOverlay?.querySelector("[data-preview-close]")?.addEventListener("click", closePreview);
