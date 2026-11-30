// Zaujyn public site: small progressive enhancements only. Every page works without it.
(function () {
  var SUPABASE_URL = '__SUPABASE_URL__';
  var SUPABASE_KEY = '__SUPABASE_KEY__';

  // 1. Login links (Google, email link) come back to zaujyn.com/ with the session
  //    in the address. Hand them to the app, which finishes signing in.
  var h = location.hash || '', q = location.search || '';
  if (/access_token=|refresh_token=|error_description=|type=recovery/.test(h) || /[?&](code|error_description)=/.test(q)) {
    location.replace((/type=recovery/.test(h) ? '/reset-password' : '/matches') + q + h);
    return;
  }

  // 2. Already signed in on this device? Offer "Open app" instead of "Log in / Join".
  try {
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i) || '';
      if (/^sb-.*-auth-token$/.test(k) && localStorage.getItem(k)) {
        document.querySelectorAll('[data-guest]').forEach(function (el) { el.hidden = true; });
        document.querySelectorAll('[data-member]').forEach(function (el) { el.hidden = false; });
        break;
      }
    }
  } catch (e) { /* storage blocked: keep guest buttons */ }

  // 3. Bureau contact details come from Admin → Settings, so they stay current.
  function digits(s) { return String(s || '').replace(/\D/g, ''); }
  function waDigits(s) {
    var d = digits(s);
    if (/^03\d{9}$/.test(d)) return '92' + d.slice(1);
    if (/^00/.test(d)) return d.slice(2);
    return d;
  }
  function pretty(d) { return d.length === 12 && d.indexOf('92') === 0 ? '+92 ' + d.slice(2, 5) + ' ' + d.slice(5) : (d ? '+' + d : ''); }
  if (SUPABASE_URL.indexOf('http') !== 0) return;
  fetch(SUPABASE_URL + '/rest/v1/app_settings?key=eq.bureau_contact&select=value', {
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY }
  }).then(function (r) { return r.ok ? r.json() : []; }).then(function (rows) {
    var c = (rows && rows[0] && rows[0].value) || {};
    var wa = waDigits(c.whatsapp), ph = waDigits(c.phone);
    function fill(name, text, href) {
      document.querySelectorAll('[data-contact="' + name + '"]').forEach(function (el) {
        el.textContent = text;
        if (href && el.tagName === 'A') el.href = href;
      });
      if (text) document.querySelectorAll('[data-contact-row="' + name + '"]').forEach(function (el) { el.classList.add('show'); });
    }
    if (wa) {
      var link = 'https://wa.me/' + wa + '?text=' + encodeURIComponent('Assalam o Alaikum Zaujyn, I would like to know more about your rishta service.');
      fill('whatsapp', pretty(wa), link);
      document.querySelectorAll('[data-wa-link]').forEach(function (el) { el.href = link; el.hidden = false; });
      var f = document.querySelector('.wa-float'); if (f) { f.href = link; f.classList.add('show'); }
    }
    if (ph) fill('phone', pretty(ph), 'tel:+' + ph);
    if (c.address) fill('address', c.address);
    if (c.office_hours) fill('hours', c.office_hours);
    if (wa || ph || c.address) document.querySelectorAll('[data-contact-empty]').forEach(function (el) { el.hidden = true; });
  }).catch(function () { /* offline: page still works */ });
})();
