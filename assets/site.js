// Small conveniences. Every page works with this switched off.
const form = document.querySelector("form[data-rates]");
if (form) {
  const rates = JSON.parse(form.dataset.rates);
  form.addEventListener("change", (event) => {
    if (event.target.type !== "checkbox") return;
    let total = rates.base + (form.elements.city.checked ? rates.city : 0) + (form.elements.recovery.checked ? rates.recovery : 0);
    if (rates.cap > 0) total = Math.min(total, rates.cap);
    form.querySelector("[data-total]").textContent = "$" + total.toLocaleString("en-US");
  });
}
for (const button of document.querySelectorAll("[data-copy]")) {
  button.hidden = false;
  button.addEventListener("click", async () => {
    const text = document.querySelector(button.dataset.copy).textContent;
    try { await navigator.clipboard.writeText(text); button.textContent = "Copied"; } catch { button.textContent = "Select it and copy"; }
  });
}
document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-confirm]");
  if (button && !button.dataset.armed) {
    // Asks on the button itself, so nothing is lost to one stray click.
    event.preventDefault();
    button.dataset.armed = "1";
    button.textContent = button.dataset.confirm;
  }
});
