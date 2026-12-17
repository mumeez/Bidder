/* Workspace navigation and disclosure controls. Estimate data stays in app.js. */
window.BidderWorkspace = (() => {
  'use strict';

  const byId = (id) => document.getElementById(id);
  const pages = {
    estimate: ['items-card', 'adv-other-costs'],
    scope: ['notes-card'],
    files: ['files-card'],
    changes: ['change-card'],
    proposal: ['proposal-card'],
    library: ['library-card'],
  };

  function select(page) {
    if (!Object.hasOwn(pages, page)) return;
    for (const [name, cards] of Object.entries(pages)) {
      for (const id of cards) byId(id).hidden = name !== page;
    }
    for (const button of byId('workspace-nav').querySelectorAll('button')) {
      if (button.dataset.page === page) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    if (page === 'proposal') window.BidderProposal.sync();
    if (page === 'library') window.BidderLibrary.sync();
  }

  function init() {
    byId('workspace-nav').addEventListener('click', (event) => {
      const button = event.target.closest('[data-page]');
      if (button && !button.hasAttribute('aria-current')) select(button.dataset.page);
    });

    for (const button of document.querySelectorAll('.disclosure')) {
      const content = byId(button.getAttribute('aria-controls'));
      button.addEventListener('click', () => {
        content.hidden = !content.hidden;
        button.setAttribute('aria-expanded', String(!content.hidden));
        if (!content.hidden && content.id !== 'project-content') {
          button.closest('.card').scrollIntoView({ block: 'nearest' });
        }
      });
    }

    const tools = byId('panel-right');
    const trigger = byId('open-pricing');
    const compact = matchMedia('(max-width: 1080px)');
    function toggleInspector(open) {
      tools.classList.toggle('inspector-open', open);
      if (compact.matches) trigger.setAttribute('aria-expanded', String(open));
      else trigger.removeAttribute('aria-expanded');
      if (open) byId('close-pricing').focus();
    }
    toggleInspector(false);
    compact.addEventListener('change', () => toggleInspector(false));
    trigger.addEventListener('click', () => {
      tools.scrollTop = 0;
      if (compact.matches) toggleInspector(!tools.classList.contains('inspector-open'));
      else byId('btn-toggle-fee-menu').focus();
    });
    byId('close-pricing').addEventListener('click', () => {
      toggleInspector(false);
      trigger.focus();
    });
    document.addEventListener('pointerdown', (event) => {
      if (tools.classList.contains('inspector-open') && !tools.contains(event.target) && !trigger.contains(event.target)) {
        toggleInspector(false);
      }
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && tools.classList.contains('inspector-open') && byId('modal-overlay').classList.contains('modal-hidden')) {
        byId('close-pricing').click();
      }
    });
  }

  return { init, select };
})();
