/* تثبيت التطبيق على آيفون/آيباد: أبل لا تسمح بزر تثبيت تلقائي، فنعرض الخطوات للمستخدم */
  (function () {
    var ua = navigator.userAgent || '';
    var isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    var standalone = window.navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
    if (!isIOS || standalone) return;
    var ib = document.getElementById('installBtn'), sheet = document.getElementById('iosSheet'), steps = document.getElementById('iosSteps');
    var share = '<span style="display:inline-block;border:1px solid #1A9BD7;border-radius:6px;padding:0 6px;color:#1A9BD7">⬆︎</span>';
    var html;
    if (/CriOS/.test(ua)) {
      html = '<ol style="margin:0;padding-right:20px">' +
        '<li>اضغط زر المشاركة ' + share + ' في شريط العنوان أعلى الصفحة.</li>' +
        '<li>اختر <b>«إضافة إلى الصفحة الرئيسية»</b> (إن لم تظهر، مرّر للأسفل أو اضغط «تعديل الإجراءات»).</li>' +
        '<li>اضغط <b>«إضافة»</b>، فتظهر أيقونة التطبيق على الشاشة.</li></ol>';
    } else if (/FxiOS|EdgiOS|FBAN|FBAV|Instagram|Line\/|WhatsApp|GSA\//.test(ua) || !/Safari/.test(ua)) {
      html = '<p style="margin:0 0 6px">هذا المتصفح لا يدعم إضافة التطبيق. افتح الرابط في <b>Safari</b>:</p>' +
        '<ol style="margin:0;padding-right:20px"><li>انسخ رابط الصفحة.</li><li>افتح Safari والصق الرابط.</li>' +
        '<li>اضغط زر المشاركة ' + share + ' ثم <b>«إضافة إلى الصفحة الرئيسية»</b> ثم <b>«إضافة»</b>.</li></ol>';
    } else {
      html = '<ol style="margin:0;padding-right:20px">' +
        '<li>اضغط زر المشاركة ' + share + ' أسفل الشاشة (أو زر <b>•••</b> ثم «مشاركة»).</li>' +
        '<li>مرّر للأسفل واختر <b>«إضافة إلى الصفحة الرئيسية»</b>.</li>' +
        '<li>اضغط <b>«إضافة»</b>، فتظهر أيقونة التطبيق على الشاشة.</li></ol>';
    }
    steps.innerHTML = html;
    function open() { sheet.classList.remove('hidden'); }
    function close() { sheet.classList.add('hidden'); }
    ib.textContent = '⬇ تثبيت التطبيق';
    ib.classList.remove('hidden');
    ib.addEventListener('click', open);
    document.getElementById('iosClose').addEventListener('click', close);
    sheet.addEventListener('click', function (e) { if (e.target === sheet) close(); });
    try { if (!localStorage.getItem('iosInstallShown')) { localStorage.setItem('iosInstallShown', '1'); setTimeout(open, 800); } } catch (e) {}
  })();
