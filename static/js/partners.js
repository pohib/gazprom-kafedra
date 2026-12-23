$(document).ready(function () {
    const $zoom = $('#map-zoom');
    const $wrapper = $('#map-zoom-wrapper');
    const $zoomValue = $('#zoom-value');
    
    let scale = 1;
    let translateX = 0, translateY = 0;
    let isDragging = false;
    let lastX, lastY;
    let hoverTimeout, isHoveringMarker = false;
    let containerRect = {};
    let maxTranslateX = 0, minTranslateX = 0;
    let maxTranslateY = 0, minTranslateY = 0;

    function updateBoundaries() {
        const $container = $('.map-container');
        containerRect = $container[0].getBoundingClientRect();

        const baseMaxX = (containerRect.width * (1 - 1/scale)) / 2;
        const baseMaxY = (containerRect.height * (1 - 1/scale)) / 2;

        const expandX = 1.2;
        maxTranslateX = baseMaxX * expandX;
        minTranslateX = -maxTranslateX;

        maxTranslateY = baseMaxY;
        minTranslateY = -maxTranslateY;
    }

    function applyZoom(value) {
        scale = value / 100;
        
        updateBoundaries();
        translateX = Math.max(minTranslateX, Math.min(maxTranslateX, translateX));
        translateY = Math.max(minTranslateY, Math.min(maxTranslateY, translateY));

        const markerScale = Math.max(0.35, Math.min(1.1, 1 / Math.sqrt(scale) * 0.98));
        const labelScale = Math.max(0.45, Math.min(1.15, 1 / Math.sqrt(scale) * 1.02));
        const popoverScale = Math.max(0.4, Math.min(1.1, 1 / Math.sqrt(scale) * 0.95));

        if (scale > 1) {
            $wrapper.addClass('draggable');
        } else {
            $wrapper.removeClass('draggable');
            translateX = 0;
            translateY = 0;
        }

        
        const labelOffsetPx = Math.max(3, Math.min(14, 8 * (1 / Math.pow(scale, 0.4))));
        $wrapper[0].style.setProperty('--label-offset', labelOffsetPx + 'px');
        const popoverMargin = Math.max(6, Math.min(16, scale <= 1 ? 12 : 8 / Math.sqrt(scale)));
        const popoverYOffset = Math.max(4, Math.min(12, scale <= 1 ? 10 : 6 / Math.sqrt(scale)));
        const popoverYHiding = Math.max(6, Math.min(16, scale <= 1 ? 15 : 9 / Math.sqrt(scale)));
        
        $wrapper[0].style.setProperty('--popover-margin', popoverMargin + 'px');
        $wrapper[0].style.setProperty('--popover-y-offset', popoverYOffset + 'px');
        $wrapper[0].style.setProperty('--popover-y-hiding', popoverYHiding + 'px');

        $wrapper.css({
            'transform': `scale(${scale}) translate(${translateX}px, ${translateY}px)`
        });
        
        $wrapper[0].style.setProperty('--marker-scale', markerScale);
        $wrapper[0].style.setProperty('--label-scale', labelScale);
        $wrapper[0].style.setProperty('--popover-scale', popoverScale);
        
        const displayValue = Math.round(value);

        $zoomValue.text(displayValue + '%');
        $zoom.attr('aria-valuetext', displayValue + '%');

        const $container = $zoom.closest('.zoom-control-container');
        const containerRect = $container[0].getBoundingClientRect();
        const sliderRect = $zoom[0].getBoundingClientRect();
        const min = parseInt($zoom[0].min);
        const max = parseInt($zoom[0].max);
        const range = max - min;
        const percent = (value - min) / range;
        
        const sliderLeftOffset = sliderRect.left - containerRect.left;
        const thumbLeftInSlider = percent * (sliderRect.width - 24);
        const thumbLeftInContainer = sliderLeftOffset + thumbLeftInSlider + 12;
        
        $zoomValue.css({
            'left': thumbLeftInContainer + 'px',
            'transform': 'translateX(-50%) scale(1)'
        });
    }

    applyZoom(80);

    updateBoundaries();

    setTimeout(() => {
        $zoomValue.css('transform', 'translateX(-50%) scale(0)');
    }, 1500);

    $zoom.on('input', function () {
        const val = parseInt(this.value);
        applyZoom(val);
        clearTimeout(window.zoomLabelTimeout);
        window.zoomLabelTimeout = setTimeout(() => {
            $zoomValue.css('transform', 'translateX(-50%) scale(0)');
        }, 1500);
    });

    const mapContainer = $('.map-container')[0];
    
    mapContainer.addEventListener('mousedown', startDrag, { passive: false });
    mapContainer.addEventListener('touchstart', startDrag, { passive: false });
    
    document.addEventListener('mousemove', drag, { passive: false });
    document.addEventListener('touchmove', drag, { passive: false });
    document.addEventListener('mouseup', endDrag, { passive: false });
    document.addEventListener('touchend', endDrag, { passive: false });
    
    function startDrag(e) {
        if (e.target.closest('.zoom-control-container, .map-marker, .city-label')) return;
        if (scale <= 1) return;
        isDragging = true;
        $wrapper.addClass('dragging');
        
        lastX = e.type === 'mousedown' ? e.clientX : e.touches[0].clientX;
        lastY = e.type === 'mousedown' ? e.clientY : e.touches[0].clientY;
        
        updateBoundaries();
        
        e.preventDefault();
    }
    
    function drag(e) {
        if (!isDragging || scale <= 1) return;
        
        const clientX = e.type === 'mousemove' ? e.clientX : e.touches[0].clientX;
        const clientY = e.type === 'mousemove' ? e.clientY : e.touches[0].clientY;
        
        const deltaX = clientX - lastX;
        const deltaY = clientY - lastY;

        translateX = Math.max(minTranslateX, Math.min(maxTranslateX, translateX + deltaX));
        translateY = Math.max(minTranslateY, Math.min(maxTranslateY, translateY + deltaY));
        
        $wrapper.css({
            'transform': `scale(${scale}) translate(${translateX}px, ${translateY}px)`
        });
        
        lastX = clientX;
        lastY = clientY;
        e.preventDefault();
    }
    
    function endDrag() {
        if (!isDragging) return;
        
        isDragging = false;
        $wrapper.removeClass('dragging');

        const clampX = Math.max(minTranslateX, Math.min(maxTranslateX, translateX));
        const clampY = Math.max(minTranslateY, Math.min(maxTranslateY, translateY));
        
        if (Math.abs(translateX - clampX) > 0.5 || Math.abs(translateY - clampY) > 0.5) {
            $wrapper.css({
                'transition': 'transform 0.3s cubic-bezier(0.25, 0.46, 0.45, 0.94)',
                'transform': `scale(${scale}) translate(${clampX}px, ${clampY}px)`
            });
            
            setTimeout(() => {
                translateX = clampX;
                translateY = clampY;
                $wrapper.css('transition', '');
            }, 300);
        }
    }

    $wrapper.on('wheel', function(e) {
        e.preventDefault();
        
        const zoomStep = 10;
        const currentValue = parseInt($zoom.val());
        
        let newValue;
        if (e.originalEvent.deltaY < 0) {
            newValue = Math.min(800, currentValue + zoomStep);
        } else {
            newValue = Math.max(80, currentValue - zoomStep);
        }
        
        $zoom.val(newValue);
        applyZoom(newValue);
    });

    function showMarkerPopover($marker) {
        const $label = $marker.find('.city-label');
        const $popover = $marker.find('.popover.map-popover');
        $marker.attr('aria-expanded', 'true').css('z-index', '40');
        $label.css('z-index', '41');
        $popover.css('z-index', '49').stop(true, true).css('visibility', 'visible').fadeTo(180, 1);
    }

    function hideMarkerPopover($marker) {
        if (!$marker.length) return;
        $marker.attr('aria-expanded', 'false').css('z-index', '20');
        $marker.find('.city-label').css('z-index', '40');
        $marker.find('.popover.map-popover').css('z-index', '48').stop(true, true).fadeTo(160, 0, function () {
            $(this).css('visibility', 'hidden');
        });
    }

    $('.map-marker').on('mouseenter focusin click', function () {
        clearTimeout(hoverTimeout);
        showMarkerPopover($(this));
    });

    $('.map-marker').on('mouseleave focusout', function () {
        const $marker = $(this);
        hoverTimeout = setTimeout(() => {
            const focusedInside = $marker[0].contains(document.activeElement);
            const hoveredInside = $marker.is(':hover');
            if (!focusedInside && !hoveredInside) hideMarkerPopover($marker);
        }, 70);
    });

    $('.map-marker').on('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            showMarkerPopover($(this));
        } else if (event.key === 'Escape') {
            event.preventDefault();
            hideMarkerPopover($(this));
        }
    });
});
