// Fill these in before going live. Empty values fall back to the contact email.
var CONFIG = {
  brand: "Contractor Growth Stack",
  email: "",            // e.g. "hello@yourdomain.com"
  phone: "",            // e.g. "(813) 555-0100"
  address: "",          // business mailing address (required for SMS registration and cold email)
  bookingUrl: "",       // Calendly / GoHighLevel booking link for a 15-minute call
  roofreplyUrl: "",     // RoofReply landing page once it's live
  pay: {                // Stripe Payment Links
    revive: "",
    reviewrise: "",
    reviewriseClient: "",  // $197/mo RoofReply client price
    certchase: "",
  },
};

(function () {
  var c = CONFIG;
  var mail = c.email ? "mailto:" + c.email : "#contact";
  document.querySelectorAll("[data-link]").forEach(function (a) {
    var k = a.getAttribute("data-link");
    var url = k === "booking" ? c.bookingUrl : k === "roofreply" ? c.roofreplyUrl : k.indexOf("pay-") === 0 ? c.pay[k.slice(4)] : "";
    a.setAttribute("href", url || (c.bookingUrl || mail));
    if (/^https?:/.test(a.getAttribute("href"))) { a.target = "_blank"; a.rel = "noopener"; }
  });
  document.querySelectorAll("[data-text]").forEach(function (el) {
    var v = c[el.getAttribute("data-text")];
    if (v) el.textContent = v; else if (el.hasAttribute("data-hide-empty")) el.hidden = true;
  });
  var y = document.getElementById("year"); if (y) y.textContent = new Date().getFullYear();
})();
