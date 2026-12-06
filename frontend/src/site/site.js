// Shared behaviour for the marketing pages: the mobile menu and closing the
// header dropdowns. Everything else works without JavaScript.

const menuToggle = document.querySelector('[data-menu-toggle]')
const siteNav = document.getElementById('site-nav')

function closeDropdowns(except = null) {
    document.querySelectorAll('.lp-dropdown[open]').forEach((dropdown) => {
        if (dropdown !== except) dropdown.open = false
    })
}

if (menuToggle && siteNav) {
    menuToggle.addEventListener('click', () => {
        const open = !siteNav.classList.contains('is-open')
        siteNav.classList.toggle('is-open', open)
        menuToggle.setAttribute('aria-expanded', String(open))
        menuToggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu')
        menuToggle.firstElementChild.textContent = open ? '✕' : '☰'
    })
}

document.addEventListener('click', (event) => {
    closeDropdowns(event.target.closest('.lp-dropdown'))
})

document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    closeDropdowns()
    if (menuToggle && siteNav?.classList.contains('is-open')) menuToggle.click()
})
