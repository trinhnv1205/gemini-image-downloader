// Giới thiệu sản phẩm khác: chỉ là liên kết, không gửi dữ liệu gì
"use strict";
(() => {
  const box = document.getElementById("promos");
  if (!box) return;
  const text = (key, fallback) => chrome.i18n.getMessage(key) || fallback;
  document.getElementById("moreTitle").textContent = text("moreTitle", "More free things we made");
  const items = [
    ["Happy Cat", "cat", "promoCat", "A tiny 3D cat that lives in your browser", "https://chromewebstore.google.com/detail/fjiipbmflhkfpelgomdgckjecnhegphb"],
    ["Crayon Farm", "farm", "promoFarm", "Cozy crayon farm game, plays in your browser", "https://farm.kryuo.com/"],
    ["Pencil Battlefield", "pencil", "promoPencil", "Hand-drawn strategy battles, plays in your browser", "https://pencil.kryuo.com/"],
  ];
  for (const [name, icon, key, fallback, url] of items) {
    const link = document.createElement("a");
    link.className = "promo";
    link.target = "_blank";
    link.rel = "noreferrer";
    link.href = `${url}?utm_source=gemini-image-downloader&utm_medium=extension&utm_campaign=more`;
    const img = document.createElement("img");
    img.src = chrome.runtime.getURL(`promo/${icon}.png`);
    img.alt = "";
    const body = document.createElement("span");
    const title = document.createElement("strong");
    title.textContent = name;
    const desc = document.createElement("small");
    desc.textContent = text(key, fallback);
    body.append(title, desc);
    link.append(img, body);
    box.append(link);
  }
})();
