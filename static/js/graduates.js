function setVisible(element, visible) {
        if (element) element.classList.toggle('u-hidden', !visible);
    }

    function filterGraduates(year, trigger) {
        const cards = document.querySelectorAll('.graduate-card');
        const buttons = document.querySelectorAll('.filter-btn-1');
        buttons.forEach(btn => {
            btn.classList.remove('active');
            btn.setAttribute('aria-pressed', 'false');
        });
        if (trigger) {
            trigger.classList.add('active');
            trigger.setAttribute('aria-pressed', 'true');
        }
        let visibleCount = 0;
        cards.forEach(card => {
            const visible = year === 'all' || card.dataset.year === year;
            setVisible(card, visible);
            if (visible) visibleCount += 1;
        });
        const status = document.getElementById('graduateFilterStatus');
        if (status) {
            const total = cards.length;
            status.textContent = year === 'all'
                ? `Показаны ${visibleCount} из ${total} выпускников`
                : `Выпускники ${year}: ${visibleCount} из ${total}`;
        }
    }
    document.querySelectorAll('.filter-btn-1[data-filter-year]').forEach(button => {
        button.addEventListener('click', () => filterGraduates(button.dataset.filterYear, button));
    });

    document.querySelectorAll(".read-more-link[data-graduate-name]").forEach(button => {
        button.addEventListener("click", () => {
            const data = button.dataset;
            openModal(
                data.graduateName, data.graduateGroup, data.graduateYear,
                data.graduateSpecialization, data.graduateDescription, data.graduatePhoto,
                data.graduateStatus, data.graduateVkr, data.graduateSupervisor,
                data.graduateSkills, data.graduateAchievements, data.graduateWork,
                data.graduateContacts,
            );
        });
    });

    let graduateModalReturnFocus = null;

    function openModal(name, group, year, spec, desc, photo, status, vkr, supervisor, skills, achievements, work, contacts) {
        const modal = document.getElementById('graduateModal');
        const infoSide = document.querySelector('.modal-info-side');
        const isValid = (val) => val && val !== '' && val !== 'None' && val !== 'undefined';
        graduateModalReturnFocus = document.activeElement;
        graduateModalReturnFocus?.setAttribute('aria-expanded', 'true');
        modal.setAttribute('aria-hidden', 'false');
        document.getElementById('modalName').innerText = name;
        const meta = document.getElementById('modalMeta');
        const groupIcon = document.createElement('i');
        groupIcon.className = 'fas fa-users';
        const yearIcon = document.createElement('i');
        yearIcon.className = 'fas fa-calendar-alt';
        meta.replaceChildren(
            groupIcon,
            document.createTextNode(` ${group}   `),
            yearIcon,
            document.createTextNode(` ${year}`)
        );
        document.getElementById('modalSpec').innerText = spec;
        document.getElementById('modalDesc').innerText = isValid(desc) ? desc : "Биография выпускника скоро будет дополнена.";
        const statusEl = document.getElementById('modalStatus');
        if (statusEl) {
            if (isValid(status)) {
                const statusIcon = document.createElement('i');
                statusIcon.className = 'fas fa-graduation-cap';
                statusEl.replaceChildren(
                    statusIcon,
                    document.createTextNode(` ${status}`)
                );
                setVisible(statusEl, true);
            } else {
                setVisible(statusEl, false);
            }
        }
        const img = document.getElementById('modalPhoto');
        const placeholder = document.getElementById('modalPhotoPlaceholder');
        if (img && placeholder) {
            if (isValid(photo)) {
                img.src = photo;
                img.alt = "Фотография выпускника: " + name;
                img.decoding = "async";
                setVisible(img, true);
                setVisible(placeholder, false);
            } else {
                setVisible(img, false);
                setVisible(placeholder, true);
            }
        }
        const setField = (id, value, boxId) => {
            const field = document.getElementById(id);
            const box = document.getElementById(boxId);
            if (field && box) {
                if (isValid(value)) {
                    field.textContent = value;
                    setVisible(box, true);
                } else {
                    setVisible(box, false);
                }
            }
        };
        setField('modalVkr', vkr, 'boxVkr');
        setField('modalSupervisor', supervisor, 'boxSupervisor');
        setField('modalWork', work, 'boxWork');
        setField('modalAchievements', achievements, 'boxAchievements');

        const contactsField = document.getElementById('modalContacts');
        const contactsBox = document.getElementById('boxContacts');
        if (contactsField && contactsBox) {
            contactsField.replaceChildren();
            let contactItems = [];
            try {
                const parsed = JSON.parse(contacts || '[]');
                if (Array.isArray(parsed)) contactItems = parsed;
            } catch (error) {
                console.error('Unable to parse graduate contact data.', error);
            }
            contactItems.forEach((contact, index) => {
                if (!contact || typeof contact.label !== 'string') return;
                if (index > 0) contactsField.appendChild(document.createTextNode('; '));
                if (contact.type === 'text') {
                    contactsField.appendChild(document.createTextNode(contact.label));
                    return;
                }
                if (contact.type !== 'link' && contact.type !== 'social') return;
                const appendLinkOrText = (label, url) => {
                    let safeUrl = '';
                    try {
                        const parsedUrl = new URL(url, window.location.origin);
                        if (
                            ['http:', 'https:'].includes(parsedUrl.protocol)
                            && parsedUrl.hostname
                            && !parsedUrl.username
                            && !parsedUrl.password
                            && /^https?:\/\//i.test(url)
                            && ![...url].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
                            && !url.includes('\\')
                        ) safeUrl = parsedUrl.href;
                    } catch (error) {
                        safeUrl = '';
                    }
                    if (!safeUrl) {
                        contactsField.appendChild(document.createTextNode(label));
                        return;
                    }
                    const link = document.createElement('a');
                    link.className = 'contact-link';
                    link.href = safeUrl;
                    link.target = '_blank';
                    link.rel = 'noopener noreferrer';
                    link.textContent = label;
                    contactsField.appendChild(link);
                };
                if (contact.type === 'social') {
                    contactsField.appendChild(document.createTextNode(contact.label + ': '));
                    appendLinkOrText('перейти', contact.url);
                } else {
                    appendLinkOrText(contact.label, contact.url);
                }
            });
            setVisible(contactsBox, contactsField.childNodes.length > 0);
        }
        const skillsContainer = document.getElementById('modalSkills');
        const boxSkills = document.getElementById('boxSkills');
        if (skillsContainer && boxSkills) {
            if (isValid(skills)) {
                skillsContainer.replaceChildren();
                skills.split(',').forEach(s => {
                    const cleanSkill = s.trim();
                    if (cleanSkill) {
                        const span = document.createElement('span');
                        span.className = 'skill-tag-v2';
                        span.innerText = cleanSkill;
                        skillsContainer.appendChild(span);
                    }
                });
                setVisible(boxSkills, true);
            } else {
                setVisible(boxSkills, false);
            }
        }
        modal.classList.add('active');
        document.documentElement.classList.add('graduate-modal-open');
        document.body.classList.add('graduate-modal-open');
        modal.querySelector('.modal-close')?.focus();
        if (infoSide) infoSide.scrollTop = 0;
    }
    function closeModal() {
        const modal = document.getElementById('graduateModal');
        if (!modal.classList.contains('active')) return;
        modal.classList.remove('active');
        modal.setAttribute('aria-hidden', 'true');
        document.documentElement.classList.remove('graduate-modal-open');
        document.body.classList.remove('graduate-modal-open');
        const returnFocus = graduateModalReturnFocus;
        graduateModalReturnFocus = null;
        returnFocus?.setAttribute('aria-expanded', 'false');
        if (returnFocus?.isConnected && typeof returnFocus.focus === 'function') {
            returnFocus.focus({ preventScroll: true });
        }
    }
    document.addEventListener('keydown', function(e) {
        const modal = document.getElementById('graduateModal');
        if (!modal.classList.contains('active')) return;
        if (e.key === 'Escape') {
            e.preventDefault();
            closeModal();
            return;
        }
        if (e.key !== 'Tab') return;
        const focusable = [...modal.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
            .filter(element => element.getClientRects().length > 0
                && getComputedStyle(element).visibility !== 'hidden'
                && !element.closest('[aria-hidden="true"]'));
        if (!focusable.length) {
            e.preventDefault();
            return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && (document.activeElement === first || !modal.contains(document.activeElement))) {
            e.preventDefault();
            last.focus();
        } else if (!e.shiftKey && (document.activeElement === last || !modal.contains(document.activeElement))) {
            e.preventDefault();
            first.focus();
        }
    });
    const graduateModal = document.getElementById('graduateModal');
    graduateModal?.addEventListener('click', event => {
        if (event.target === graduateModal) closeModal();
    });
    graduateModal?.querySelector('[data-graduate-action="close"]')
        ?.addEventListener('click', closeModal);
