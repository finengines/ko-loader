const REPO = "finengines/ko-loader"

const links = document.getElementById("nav-links")
const burger = document.querySelector(".nav-hamburger")

burger?.addEventListener("click", () => {
  const open = links.classList.toggle("is-open")
  burger.setAttribute("aria-expanded", String(open))
})

links?.querySelectorAll("a").forEach((link) => {
  link.addEventListener("click", () => {
    links.classList.remove("is-open")
    burger?.setAttribute("aria-expanded", "false")
  })
})

async function fillDownload() {
  const button = document.getElementById("mac-download")
  const file = document.getElementById("mac-file")
  if (!button || !file) return

  try {
    const response = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`)
    if (!response.ok) return
    const release = await response.json()
    const asset = (release.assets || []).find((item) =>
      /\.(dmg|zip)$/i.test(item.name)
    )
    if (!asset) return
    button.href = asset.browser_download_url
    button.textContent = `Download ${release.tag_name}`
    button.classList.remove("download-btn--soon")
    file.textContent = asset.name
  } catch {
    // Keep the source fallback if GitHub is unreachable.
  }
}

fillDownload()
