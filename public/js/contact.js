/* Public contact and grievance form. Mirrors the server validation in
   src/domain/support-request.mjs, then POSTs JSON to /IBA/api/support. */
(function () {
  "use strict";

  var form = document.getElementById("contactForm");
  if (!form) return;

  var formWrap = document.getElementById("contactFormWrap");
  var errorBox = document.getElementById("contactError");
  var success = document.getElementById("contactSuccess");
  var successMessage = document.getElementById("contactSuccessMessage");
  var reference = document.getElementById("contactReference");
  var submit = document.getElementById("contactSubmit");
  var count = document.getElementById("contactCount");

  var nameInput = document.getElementById("contactName");
  var emailInput = document.getElementById("contactEmail");
  var phoneInput = document.getElementById("contactPhone");
  var loginInput = document.getElementById("contactLogin");
  var topicInput = document.getElementById("contactTopic");
  var messageInput = document.getElementById("contactMessage");
  var consentInput = document.getElementById("contactConsent");

  var sending = false;
  var EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;

  function clean(value) {
    return String(value == null ? "" : value).replace(/^\s+|\s+$/g, "");
  }

  function digits(value) {
    var text = clean(value).replace(/\D/g, "");
    if (text.length === 12 && text.slice(0, 2) === "91") text = text.slice(2);
    if (text.length === 11 && text.charAt(0) === "0") text = text.slice(1);
    return text;
  }

  function showError(message, field) {
    errorBox.textContent = message;
    errorBox.classList.add("show");
    if (field) {
      field.setAttribute("aria-invalid", "true");
      field.focus();
    }
  }

  function clearError() {
    errorBox.textContent = "";
    errorBox.classList.remove("show");
  }

  function updateCount() {
    if (count) count.textContent = String(messageInput.value.length);
  }

  if (messageInput) {
    messageInput.addEventListener("input", updateCount);
    updateCount();
  }

  form.addEventListener("input", function (event) {
    if (event.target && event.target.removeAttribute) {
      event.target.removeAttribute("aria-invalid");
    }
    if (errorBox.classList.contains("show")) clearError();
  });

  function validate() {
    var name = clean(nameInput.value).replace(/\s+/g, " ");
    if (name.length < 2) return "Enter your full name.";
    if (name.length > 80) return "Name must be 80 characters or fewer.";

    var email = clean(emailInput.value).toLowerCase();
    if (email.length > 254) return "Email address is too long.";
    if (email && !EMAIL_PATTERN.test(email)) return "Enter a valid email address.";

    var phone = digits(phoneInput.value);
    if (clean(phoneInput.value) && phone.length !== 10) return "Enter a 10-digit phone number.";
    if (!email && !phone) return "Enter an email address or a 10-digit phone number.";

    var login = clean(loginInput.value);
    if (login && !/^[0-9]{10}$/.test(login)) {
      return "Login ID must be exactly 10 digits (numbers only).";
    }

    var message = clean(messageInput.value);
    if (message.length < 10) return "Please describe your request in at least 10 characters.";
    if (message.length > 3000) return "Your message must be 3,000 characters or fewer.";

    if (!consentInput.checked) return "Please confirm that you have read the Privacy Policy.";

    return "";
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    if (sending) return;

    var problem = validate();
    if (problem) {
      showError(problem, null);
      return;
    }

    sending = true;
    clearError();
    submit.disabled = true;
    submit.textContent = "Sending\u2026";

    var payload = {
      name: clean(nameInput.value),
      email: clean(emailInput.value),
      phone: clean(phoneInput.value),
      login: clean(loginInput.value),
      topic: topicInput.value,
      message: clean(messageInput.value)
    };

    fetch("/IBA/api/support", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(payload)
    }).then(function (response) {
      return response.json().catch(function () { return null; }).then(function (data) {
        if (!response.ok || !data || !data.ok) {
          throw new Error(data && typeof data.error === "string"
            ? data.error
            : "Could not send your message. Please try again.");
        }
        return data;
      });
    }).then(function (data) {
      formWrap.hidden = true;
      success.classList.add("show");
      successMessage.textContent = data.message || "Your message has been recorded. The administrator will reply using the contact details you provided.";
      reference.textContent = data.reference || "Recorded";
      form.reset();
      updateCount();
      success.focus();
      sending = false;
    }).catch(function (error) {
      showError(error && error.message ? error.message : "Could not send your message. Please try again.", null);
      sending = false;
    }).then(function () {
      submit.disabled = false;
      submit.textContent = "Send message";
    });
  });
})();
