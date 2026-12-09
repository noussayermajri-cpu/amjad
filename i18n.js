/* اللغة: عربي / English — يترجم واجهة التطبيق عند اختيار English دون المساس بالبيانات أو الرسائل المرسلة */
(function () {
  var LS = window.localStorage, lang = 'ar';
  try { lang = JSON.parse(LS.getItem('amjad_lang') || '"ar"') === 'en' ? 'en' : 'ar'; } catch (e) {}
  var D = {
    // ===== عام =====
    'إدارة مدارس الأمجاد العالمية': 'Al-Amjad International Schools Administration',
    'مدارس الأمجاد العالمية': 'Al-Amjad International Schools',
    'إدارة الأمجاد': 'Al-Amjad Admin',
    'قسم البنين': 'Boys Section',
    'الرئيسية': 'Home', 'الأجندة': 'Agenda', 'خروج': 'Sign out', 'تسجيل الدخول': 'Sign in',
    'جارٍ التحميل': 'Loading', 'جارٍ التحقق': 'Verifying', 'جارٍ الإرسال': 'Sending', 'جارٍ الحفظ': 'Saving',
    'جارٍ التحديث': 'Updating', 'جارٍ التوزيع': 'Distributing', 'جارٍ الحصر': 'Checking', 'جارٍ تحميل': 'Loading',
    'جارٍ إنشاء': 'Creating', 'جارٍ تحميل النموذج': 'Loading form', 'جارٍ تحميل القائمة': 'Loading list',
    'جارٍ إعداد التقرير': 'Preparing report', 'جارٍ إنشاء التقرير': 'Creating report', 'جارٍ إنشاء الأجندة': 'Creating agenda',
    'جارٍ تغيير التاريخ': 'Changing date', 'جارٍ تجهيز ملف': 'Preparing file', 'جارٍ إنشاء PDF': 'Creating PDF',
    'إعادة المحاولة': 'Try again', 'تحديث': 'Refresh', 'حفظ': 'Save', 'إلغاء': 'Cancel', 'إغلاق': 'Close', 'حذف': 'Delete',
    'تعديل': 'Edit', 'إرسال': 'Send', 'إرسال الآن': 'Send now', 'التالي': 'Next', 'السابق': 'Back', 'لاحقاً': 'Later',
    'فهمت': 'Got it', 'نعم': 'Yes', 'اختر': 'Choose', 'اضغط': 'Tap', 'افتح': 'Open', 'فتح': 'Open', 'عرض': 'View',
    'طباعة': 'Print', 'مشاركة': 'Share', 'نقل': 'Move', 'إضافة': 'Add', 'بحث': 'Search', 'الكل': 'All', 'مطلوب': 'Required',
    'تثبيت': 'Install', 'تثبيت التطبيق': 'Install app', 'تثبيت التطبيق على الآيفون': 'Install the app on iPhone',
    'عرض فقط': 'View only', 'لا يوجد ما يحتاج متابعة': 'Nothing needs follow-up', 'يحتاج متابعتك': 'Needs your follow-up',
    'آخر تحديث': 'Last updated', 'تم التحديث': 'Updated', 'تم الحفظ': 'Saved', 'تم الحذف': 'Deleted', 'تم الحفظ بنجاح': 'Saved successfully',
    'تم الحفظ في الملف': 'Saved to the file', 'تم حفظ المسودة': 'Draft saved', 'تم إرسال': 'Sent', 'تم الإرسال والحفظ': 'Sent and saved',
    'تم اختيار': 'Selected', 'خطأ': 'Error', 'جاهز': 'Ready', 'مسودة': 'Draft', 'معتمدة': 'Approved', 'مجدولة': 'Scheduled',
    'أُرسلت': 'Sent', 'أُرسل': 'Sent', 'أُرسلت إلى': 'Sent to', 'معلّق': 'Pending', 'مغلقة': 'Closed', 'مقبول': 'Acceptable',
    'ممتاز': 'Excellent', 'جيد جداً': 'Very good', 'جيد': 'Good', 'متحقق': 'Met', 'غير متحقق': 'Not met', 'جزئياً': 'Partly',
    'لا ينطبق': 'N/A', 'حتى الآن': 'so far', 'إلى': 'to', 'من': 'from', 'أو': 'or', 'ثم': 'then', 'حتى': 'until',
    'بدون اتصال': 'Offline', 'لا يوجد اتصال بالإنترنت': 'No internet connection', 'تعذر الاتصال': 'Connection failed',
    'تعذر الاتصال بالإنترنت': 'No internet connection', 'تعذر الاتصال، حاول مرة أخرى': 'Connection failed, try again',
    'تعذر الاتصال، تحقق من الإنترنت': 'Connection failed, check the internet', 'تعذر الاتصال بالخادم.': 'Could not reach the server.',
    'الخادم غير متاح': 'Server unavailable', 'رد غير صالح من الخادم': 'Invalid server response', 'لم يُضبط رابط الخادم في': 'Server URL not set in',
    'حدث خطأ في الخادم، حاول مرة أخرى': 'Server error, please try again', 'إجراء غير معروف': 'Unknown action', 'طلب غير صالح': 'Invalid request',
    'انتهت الجلسة، سجّل الدخول من جديد': 'Session expired, please sign in again', 'ليست لديك صلاحية': 'You do not have permission',
    'ليست لديك صلاحية لهذه اللوحة': 'You do not have access to this board', 'ليست لديك صلاحية لهذا النموذج': 'You do not have access to this form',
    'ليست لديك صلاحية التعديل هنا': 'You cannot edit here', 'ليست لديك صلاحية تغيير التاريخ': 'You cannot change the date',
    'لا توجد بيانات': 'No data', 'لا توجد بيانات في هذه الفترة': 'No data for this period', 'لا توجد سجلات حالياً': 'No records right now',
    'لا توجد سجلات في هذا اليوم': 'No records on this day', 'لا توجد نتائج لهذا البحث في هذه اللوحة': 'No results for this search on this board',
    'ابحث بالاسم': 'Search by name', 'اضغط للتفاصيل': 'Tap for details', 'اضغط لاختياره': 'Tap to select',
    'سري للغاية': 'Strictly confidential', 'رابط التطبيق': 'App link', 'نص الرسالة': 'Message text',
    'واتساب': 'WhatsApp', 'عبر واتساب': 'via WhatsApp', 'بريد': 'Email', 'بالبريد الإلكتروني': 'by email', 'خطياً': 'in writing',
    'الجوال': 'Mobile', 'تواصل': 'Contact', 'توقيع': 'Signature', 'التوقيع:': 'Signature:', 'ملاحظة': 'Note', 'ملاحظات': 'Notes',
    'ملاحظات عامة': 'General notes', 'ملاحظة سريعة': 'Quick note', 'رقم': 'No.', 'أ.': 'Mr.', 'الأستاذ': 'Mr.', 'المحترم': '',
    'التاريخ': 'Date', 'اليوم': 'Today', 'يوم': 'day', 'يوماً': 'days', 'الشهر': 'Month', 'شهر': 'month', 'الحالة': 'Status',
    'النسبة': 'Rate', 'المتوسط': 'Average', 'الصفحة': 'Page', 'الحقل': 'The field', 'سجل': 'records',
    'الأحد': 'Sunday', 'الاثنين': 'Monday', 'الثلاثاء': 'Tuesday', 'الأربعاء': 'Wednesday', 'الخميس': 'Thursday', 'الجمعة': 'Friday', 'السبت': 'Saturday',
    'يناير': 'January', 'فبراير': 'February', 'مارس': 'March', 'أبريل': 'April', 'مايو': 'May', 'يونيو': 'June', 'يوليو': 'July',
    'أغسطس': 'August', 'سبتمبر': 'September', 'أكتوبر': 'October', 'نوفمبر': 'November', 'ديسمبر': 'December',
    'إجازة': 'Holiday', 'إجازة أو عطلة نهاية الأسبوع.': 'Holiday or weekend.', 'هذا اليوم إجازة أو عطلة نهاية الأسبوع.': 'This day is a holiday or weekend.',
    'هذا اليوم إجازة أو عطلة نهاية الأسبوع': 'This day is a holiday or weekend',
    // ===== الأدوار =====
    'الوكيل': 'Vice Principal', 'معلم': 'Teacher', 'المعلم': 'Teacher', 'المعلمون': 'Teachers', 'المعلمين': 'teachers',
    'الموجه الطلابي': 'Student Counselor', 'مدير المدرسة': 'Principal', 'المدير': 'Principal', 'المشرف التعليمي': 'Educational Supervisor',
    'المشرف': 'Supervisor', 'وكيل شؤون المعلمين': 'Vice Principal for Teacher Affairs', 'وكالة شؤون المعلمين': 'Teacher Affairs Office',
    'وكالة شؤون الطلاب': 'Student Affairs Office', 'الطالب': 'Student', 'طالب': 'student', 'الطلاب': 'Students',
    'ولي الأمر': 'Parent', 'ولي أمر الطالب': "Student's parent", 'الزائر': 'Visitor',
    // ===== تسجيل الدخول =====
    'اكتب بريدك الإلكتروني المسجّل لدى المدرسة، وسيصلك رمز دخول. يبقى الجهاز مسجلاً بعد ذلك.': 'Enter the email registered with the school and you will receive a sign-in code. This device stays signed in afterwards.',
    'إرسال رمز الدخول': 'Send sign-in code', 'رمز الدخول': 'Sign-in code', 'أرسلنا رمزاً من': 'We sent a code of', 'أرقام إلى': 'digits to',
    'تحقق من البريد (وأيضاً': 'Check your inbox (and also', 'الرسائل غير المرغوب فيها': 'spam',
    'تغيير البريد / إعادة إرسال الرمز': 'Change email / resend code', 'اكتب بريداً صحيحاً': 'Enter a valid email', 'اكتب بريدك الإلكتروني': 'Enter your email',
    'هذا البريد غير مصرّح له باستخدام التطبيق. راجع وكيل المدرسة.': 'This email is not authorized to use the app. Contact the vice principal.',
    'هذا البريد غير مصرّح له': 'This email is not authorized', 'طلبت رموزاً كثيرة، انتظر ساعة ثم حاول': 'Too many codes requested. Wait an hour and try again.',
    'انتهت صلاحية الرمز، اطلب رمزاً جديداً': 'The code expired, request a new one', 'محاولات كثيرة، اطلب رمزاً جديداً': 'Too many attempts, request a new code',
    'الرمز غير صحيح': 'Incorrect code', 'محاولات خاطئة كثيرة، حاول بعد 6 ساعات': 'Too many wrong attempts, try again in 6 hours', 'تسجيل الخروج من هذا الجهاز؟': 'Sign out of this device?',
    // ===== الرئيسية والإشعارات =====
    'الإدخال': 'Data entry', 'بانتظار الإرسال': 'Waiting to send', 'إدخال محفوظ في الجهاز': 'entry saved on this device',
    'إدخال محفوظ': 'saved entry', 'الغائبون والمتأخرون والمستأذنون': 'Absent, late and excused students',
    'مشكلة سلوكية أو سلوك متميز': 'Behavior problem or outstanding behavior', 'مساءلة إدارية': 'Administrative inquiry', 'مساءلة إدارية تُرسل مباشرة لبريد المعلم': 'Administrative notice, emailed directly to the teacher',
    'الحضور والمناوبة والطابور': 'Attendance, duty & assembly', 'غياب وتأخر المعلمين، المناوبة والإشراف والطابور، ومساءلة مباشرة بالبريد': 'Teacher absence and lateness, duty, supervision and assembly, with notices emailed directly', 'حضور الدوام': 'Work attendance', 'مدة التأخر': 'Lateness', 'الطابور الصباحي': 'Morning assembly',
    'تعديل جدول المناوبة': 'Edit duty roster', 'المناوبة الصباحية': 'Morning duty', 'المناوبة المسائية': 'Afternoon duty', 'إشراف الفسحة': 'Break supervision',
    'موجود': 'Present', 'غير موجود': 'Absent', 'متأخر': 'Late', 'لم يُرصد': 'Not recorded', 'إرسال مساءلة': 'Send notice', 'تسجيل وإرسال مساءلة': 'Record & send notice',
    'تسجيل فقط دون مساءلة': 'Record only, no notice', 'غير موجود / متأخر': 'Absent / late', 'لا توجد مناوبات في هذا اليوم.': 'No duties on this day.',
    'حصص الانتظار': 'Substitute periods', 'توزيع آلي حسب جدول المعلمين ونصاب اليوم': "Automatic assignment by teachers' timetables and daily load",
    'الزيارات الصفية وتقييم الأداء': 'Classroom visits & performance', 'الزيارات الصفية': 'Classroom visits',
    'أجندة الزيارات الشهرية، تقييم المعلم أثناء الحصة، وتقرير يُرسل له بالبريد وواتساب': 'Monthly visit agenda, in-lesson evaluation, and a report sent by email and WhatsApp',
    'حصر عدم رصد الغياب': 'Missing attendance records', 'من لم يرصد الغياب وأي الفصول لم تُرصد، مع إرسال تذكير لكل معلم': 'Who has not recorded attendance and which classes, with a reminder to each teacher',
    'نماذج المساءلات': 'Inquiry forms', 'طباعة نموذج المساءلة أو إرساله PDF بعد رد المعلم وقرار الإدارة': "Print or send the inquiry form as PDF after the teacher's reply and the decision",
    'تقارير الأداء (أسبوعي / شهري': 'Performance reports (weekly / monthly', 'قياس المدرسة في الأسبوع والشهر ومقارنتها بالفترة السابقة': 'School measures for the week and month compared with the previous period',
    'حصص الانتظار المسندة لك اليوم': 'Substitute periods assigned to you today', 'بدلاً من أ.': 'instead of Mr.',
    'ارصد غياب الفصل في حصة الانتظار، فالمعلم الغائب لا يستطيع رصده.': 'Record the class attendance during the substitute period, since the absent teacher cannot.',
    'حصة انتظار: رصد غياب': 'Substitute period: record attendance for', 'حصة انتظار (الحصة': 'Substitute period (period',
    // ===== النماذج =====
    'رصد غياب وتأخر الطلاب': 'Student absence & lateness', 'ملاحظة سلوكية على طالب': 'Behavior note on a student', 'رصد مخالفة معلم': 'Record a teacher violation',
    'رصد الغياب': 'Attendance', 'رصد غياب': 'Record attendance', 'إدخال جديد': 'New entry', 'حفظ مسودة': 'Save draft',
    'لديك إدخال غير مكتمل لهذا النموذج. هل تريد إكماله؟': 'You have an unfinished entry for this form. Continue it?',
    'بدون اتصال: تم فتح آخر نسخة محفوظة من النموذج': 'Offline: the last saved copy of the form was opened',
    'اسمك غير موجود في قائمة هذا النموذج. راجع الوكيل.': 'Your name is not on this form list. Contact the vice principal.',
    'اسمك غير موجود في قائمة النموذج. راجع الوكيل.': 'Your name is not on the form list. Contact the vice principal.',
    'اسمك غير موجود في قائمة النموذج': 'Your name is not on the form list', 'راجع الوكيل.': 'Contact the vice principal.',
    'لا يوجد غياب': 'No absences', 'لا يوجد غياب (جميع الطلاب حاضرون': 'No absences (all students present', 'جميع الطلاب حاضرون': 'All students present',
    'لم تحدّد أحداً بعد (الجميع حاضرون': 'Nobody selected yet (everyone present',
    'حدّد الطلاب الغائبين أو المتأخرين، أو اضغط': 'Select absent or late students, or tap',
    'اضغط الحالة المناسبة أمام اسم الطالب. من لا تضغط له شيئاً يُعدّ حاضراً، والضغط مرة ثانية يلغي الاختيار.': "Tap the right status next to each student. Anyone you don't tap counts as present; tapping again clears it.",
    'اكتب اسم الطالب أو الصف': 'Type the student name or class', 'اختر الطالب من القائمة': 'Choose the student from the list',
    'غائب': 'Absent', 'غائب اليوم': 'Absent all day', 'متأخر': 'Late', 'استأذن': 'Excused', 'مستأذن': 'Excused', 'استئذان': 'Excuse',
    'غاب يوم كامل': 'Absent full day', 'غاب حصة': 'Missed a period', 'عن حصة': 'from a period', 'حضور': 'Attendance',
    'الغائبون عن الحصة': 'Absent this period', 'الغائبون اليوم': 'Absent today', 'المتأخرون عن الحصة': 'Late this period', 'المتأخرون': 'Late',
    'اسم المعلم': 'Teacher name', 'الصف': 'Class', 'الفصل': 'Class', 'فصل': 'class', 'الحصة': 'Period', 'حصة': 'period', 'حصص': 'periods',
    'المادة': 'Subject', 'نوع الملاحظة': 'Note type', 'المشكلة السلوكية': 'Behavior problem', 'السلوك المتميز': 'Outstanding behavior',
    'مشكلة سلوكية': 'Behavior problem', 'سلوك متميز': 'Outstanding behavior', 'وصف الموقف': 'Describe the incident', 'وصف الواقعة': 'Incident description',
    'تصنيف مقترح من الوصف': 'Suggested category from the description', 'تم اختيار المشكلة': 'Problem selected',
    'اختر المشكلة من القائمة أعلاه.': 'Choose the problem from the list above.', 'لم يُعثر على تصنيف مناسب': 'No suitable category found',
    'اقتراح تصنيف المشكلة السلوكية من وصف المعلم (كلمات مفتاحية – بدون ذكاء اصطناعي': "Suggests the behavior category from the teacher's description (keywords — no AI",
    'الإدخال محفوظ في هذا الجهاز': 'The entry is saved on this device', 'سيُحفظ الإدخال في الجهاز ويُرسل تلقائياً عند عودة الإنترنت.': 'The entry will be saved on the device and sent automatically when the internet is back.',
    'وسيُرسل تلقائياً عند عودة الإنترنت، أو اضغط': 'and will be sent automatically when the internet is back, or tap',
    'تم تسجيل الإدخال في ملف المدرسة.': "The entry was recorded in the school's file.", 'كل شيء وصل.': 'Everything was delivered.',
    'لا توجد إدخالات معلّقة': 'No pending entries', 'حذف هذا الإدخال نهائياً؟': 'Delete this entry permanently?', 'لم يصل بعد': 'Not delivered yet',
    'مكرر في نفس الحصة': 'Duplicate in the same period', 'إشعار أولياء أمور الغائبين والمتأخرين': 'Notify parents of absent and late students', 'إشعار ولي الأمر': 'Notify parent', 'إرسال التالي': 'Send next', 'أُرسلت كل الرسائل': 'All messages sent',
    // ===== لوحات المتابعة وأسماؤها =====
    'الغياب': 'Attendance', 'السلوك والمواظبة': 'Behavior & attendance', 'متابعة المعلمين': 'Teacher follow-up', 'تقارير الطلاب': 'Student reports',
    'التقرير اليومي': 'Daily report', 'المعلمون اليوم': 'Teachers today', 'لوحة المتابعة': 'Follow-up board', 'الحالات الواردة': 'Incoming cases',
    'لوحة الموجه الطلابي': "Counselor's board", 'رصيد السلوك': 'Behavior balance', 'رصيد المواظبة': 'Attendance balance', 'ملف المعلمين': 'Teachers file',
    'رصد المخالفات': 'Violations log', 'غياب المعلمين': 'Teacher absences', 'كلاسيرا – اليوم': 'Classera – today', 'كلاسيرا – الفصول الافتراضية': 'Classera – virtual classes',
    'متابعة كلاسيرا': 'Classera follow-up', 'كلاسيرا – التحضير اليومي': 'Classera – daily lesson plans', 'كلاسيرا – الملفات المرفوعة': 'Classera – uploaded files',
    'تقرير السلوك والمواظبة للطلاب': 'Student behavior & attendance report', 'التقرير السري العلاجي': 'Confidential remedial report',
    'اتخاذ قرار / تعديل': 'Decide / edit', 'قرار / تعديل': 'Decision / edit', 'يُحفظ مباشرة في الملف، ويُنفَّذ القرار تلقائياً كما لو اخترته من الشيت.': 'Saved directly to the file; the decision runs automatically as if chosen in the sheet.',
    'تم حفظ القرار': 'Decision saved', 'هل تريد إبلاغ': 'Do you want to notify', 'بالقرار الآن؟ تُفتح الرسالة جاهزة، وتراجعها ثم تضغط إرسال.': 'of the decision now? The message opens ready; review it and tap send.',
    'إرسال القرار لولي الأمر (واتساب': 'Send the decision to the parent (WhatsApp', 'إرسال القرار للمعلم (بريد': 'Send the decision to the teacher (email',
    'واتساب ولي الأمر': "Parent's WhatsApp", 'لا يوجد رقم لولي الأمر في الملف': 'No parent number in the file',
    'لتغيير اليوم افتح لوحة': 'To change the day, open the board', 'وغيّر التاريخ منها.': 'and change the date there.', 'عرض سجلات يوم': 'Show records for',
    'آخر يوم دراسي (تلقائي': 'Last school day (automatic', 'تعذر تحميل القائمة، اضغط': 'Could not load the list, tap',
    'طريقة الاستخدام': 'How to use', 'التقرير جاهز': 'The report is ready', 'فتح التقرير': 'Open report', 'عرض التقرير': 'View report',
    'إرسال التقرير لولي الأمر': 'Send the report to the parent', 'إرسال لولي الأمر (واتساب': 'Send to parent (WhatsApp',
    'تُفتح رسالة واتساب جاهزة لولي الأمر وفيها رابط ملف': 'A ready WhatsApp message to the parent opens with a link to the file',
    'فتح الملف': 'Open file', 'فتح ملف': 'Open file', 'تاريخ التقرير': 'Report date',
    // ===== أعمدة الأوراق =====
    'حصص اليوم في الجدول': "Today's timetabled periods", 'حصص مرصودة': 'Recorded periods', 'حصص لم تُرصد': 'Unrecorded periods', 'حصة لم تُرصد': 'Unrecorded period',
    'نسبة التزام المعلمين': 'Teacher compliance', 'عدد الطلاب': 'Students', 'غائبون كل الحصص': 'Absent all periods', 'غائبون عن حصة أو أكثر': 'Absent from 1+ periods',
    'متأخرون': 'Late', 'نسبة حضور الطلاب': 'Student attendance rate', 'حصصه في الجدول اليوم': 'His periods today', 'طلاب رصدهم اليوم': 'Students recorded today',
    'المعلم الغائب': 'Absent teacher', 'المعلم المنتظر': 'Substitute teacher', 'حصص غطّاها المنتظرون': 'Periods covered by substitutes',
    'نصاب المنتظر ذلك اليوم': "Substitute's load that day", 'حالة قصوى': 'Extreme case', 'اعتمده': 'Approved by', 'وقت الاعتماد': 'Approved at',
    'التاريخ:': 'Date:', 'رقم': 'No.', 'النوع': 'Type', 'المشكلة / البند': 'Problem / item', 'الدرجة': 'Degree', 'التكرار': 'Repetition',
    'ما قام به المعلم': 'What the teacher did', 'الإجراء وفق اللائحة': 'Action per regulations', 'القرار ▼': 'Decision ▼', 'ملاحظة القرار': 'Decision note',
    'ملاحظات اليوم': "Today's notes", 'مشكلات هذا الأسبوع': "This week's problems", 'إجمالي مشكلات الفصل': 'Total problems this term',
    'حالات جديدة بانتظار إجراء': 'New cases awaiting action', 'سلوك متميز بانتظار اعتماد': 'Outstanding behavior awaiting approval',
    'طلاب حالات حرجة (د4-د5)': 'Critical cases (D4–D5)', 'طلاب بحاجة خطة علاجية': 'Students needing a remedial plan', 'رابط نموذج المعلمين': "Teachers' form link",
    'البند': 'Item', 'الإجراء النظامي المطلوب': 'Required action', 'الاسم': 'Name', 'المرحلة': 'Stage', 'الحسم المعتمد': 'Approved deduction',
    'أيام الغياب (يوم كامل)': 'Absence days (full day)', 'منها بعذر مقبول': 'Of which excused', 'غياب بدون عذر': 'Unexcused absence',
    'غياب عن حصص': 'Period absences', 'مرات التأخر': 'Times late', 'مرات الاستئذان': 'Times excused', 'تاريخ الإحالة': 'Referral date',
    'المشكلة': 'Problem', 'ملاحظة الوكيل': "Vice principal's note", 'تاريخ الجلسة': 'Session date', 'الأسباب المحتملة': 'Possible causes',
    'الخطة والأساليب العلاجية': 'Remedial plan & methods', 'ما تم تنفيذه والنتيجة': 'What was done & result', 'قرار الموجه ▼': "Counselor's decision ▼",
    'إجمالي المخالفات': 'Total violations', 'منها هذا الشهر': 'This month', 'القرار': 'Decision', 'آخر مخالفة': 'Last violation', 'آخر بند': 'Last item',
    'لفت نظر / إنذار كتابي': 'Notice / written warning', 'تنبيه': 'Alert', 'تاريخ المخالفة': 'Violation date', 'الراصد': 'Recorded by',
    'المخالفة': 'Violation', '② إرسال للمعلم': '② Send to teacher', '③ إفادة المعلم': "③ Teacher's reply", '③ القرار': '③ Decision',
    'تاريخ القرار': 'Decision date', 'حصص اليوم': "Today's periods", 'حضّرها': 'Prepared', 'نسبة التحضير %': 'Preparation %',
    'فصول افتراضية اليوم': 'Virtual classes today', 'أوقاتها والفصول': 'Times & classes', 'الحصص المجدولة (الفصل)': 'Scheduled periods (term)',
    'التحاضير المنجزة': 'Plans done', 'حصص الأسبوع': 'Periods this week', 'تحاضير الأسبوع': 'Plans this week', 'نسبة الأسبوع %': 'Week %',
    'أيام بلا تحضير (آخر 10 أيام)': 'Days without plans (last 10)', 'فصول افتراضية مضافة': 'Virtual classes added', 'حضرها المعلم': 'Attended by teacher',
    'تفعيل الافتراضية %': 'Virtual activation %', 'ملفات مرفوعة': 'Uploaded files', 'منها أوراق عمل': 'Worksheets', 'آخر رفع': 'Last upload',
    'الحصص': 'Periods', 'التحاضير': 'Plans', 'النسبة %': 'Rate %', 'العنوان': 'Title', 'الوقت': 'Time', 'الشعبة': 'Section', 'المدة (دقيقة)': 'Duration (min)',
    'دخول الفصل': 'Join class', 'الطالب': 'Student', 'نص الرسالة': 'Message text', 'واتساب ١': 'WhatsApp 1', 'واتساب ٢': 'WhatsApp 2', 'واتساب ٣': 'WhatsApp 3',
    'إرسال': 'Send', 'ابتدائي': 'Primary', 'متوسط': 'Intermediate', 'ثانوي': 'Secondary',
    // ===== الشارات =====
    'حالة بانتظار القرار': 'case awaiting decision', 'حالة بانتظار قرار الموجه': "case awaiting the counselor's decision", 'مساءلة بانتظار القرار': 'inquiry awaiting decision',
    'معلم لم يرصد الغياب': 'teacher has not recorded attendance', 'الغياب – اليوم': 'Attendance – today', 'مخالفات هذا الشهر': 'Violations this month',
    'معلمون لديهم مساءلة مفتوحة': 'Teachers with an open inquiry',
    // ===== حصص الانتظار =====
    'حدّد المعلمين الغائبين ثم اضغط': 'Select the absent teachers, then tap', 'حدّد معلماً غائباً واحداً على الأقل': 'Select at least one absent teacher',
    'توزيع تلقائي': 'Auto-assign', 'الأولوية للأقل نصاباً في اليوم، وحصة واحدة لكل معلم، ورضا نبهان وياسر شبل آخر خيار.': 'Priority to the lowest daily load, one period per teacher; Rida Nabhan and Yasser Shebl are last choice.',
    'يمكنك تغيير المعلم المنتظر من القائمة (الرقم بين القوسين': 'You can change the substitute from the list (the number in brackets',
    'نصابه ذلك اليوم).': 'is his load that day).', 'لا توجد حصص للمعلمين المحددين في هذا اليوم.': 'The selected teachers have no periods on this day.',
    'تم اعتماد حصص الانتظار': 'Substitute periods approved', 'التوزيع المعتمد ليوم': 'Approved assignment for', 'حصص الانتظار ليوم': 'Substitute periods for',
    'إبلاغ المعلمين بالبريد': 'Notify teachers by email', 'لم يُسند': 'Not assigned', 'مستثنى': 'Excluded', 'دون معلم فارغ': 'no free teacher',
    'لا حصص له يوم': 'has no periods on', 'لم يرصد الغياب بعد': 'Attendance not recorded yet', 'رصد الغياب': 'Attendance',
    // ===== الحصر =====
    'يقارن جدول الحصص بإرسالات نموذج الغياب. حصص الانتظار تُحسب على المعلم المنتظر. لليوم الجاري اختر': "Compares the timetable with attendance form submissions. Substitute periods count for the substitute. For today choose",
    'الحالية حتى لا تظهر الحصص التي لم تبدأ.': "the current one so periods that haven't started don't show.",
    'كل الحصص': 'All periods', 'حتى الحصة': 'Up to period', 'حصة مرصودة': 'periods recorded', 'غير مرصودة': 'unrecorded', 'كل الحصص مرصودة': 'All periods recorded',
    'إرسال الحصر كاملاً (واتساب': 'Send the full list (WhatsApp', 'نسخ الحصر': 'Copy list', 'نُسخ الحصر': 'List copied', 'تذكير الجميع بالبريد': 'Email everyone a reminder',
    'حسب المعلم': 'By teacher', 'حسب الفصل': 'By class', 'انتظار بدل أ.': 'substitute for Mr.', 'لا يوجد بريد في': 'No email in',
    'إرسال تذكير بالبريد إلى أ.': 'Email a reminder to Mr.', 'إرسال تذكير بالبريد لكل المعلمين في الحصر': 'Email a reminder to every teacher on the list',
    'أُرسل التذكير إلى': 'Reminder sent to', 'بلا بريد': 'no email', 'اختر جهة الاتصال': 'choose contact', 'انسخ النص': 'Copy the text',
    // ===== المساءلات =====
    'افتح نموذج أي مساءلة لطباعته أو إرساله': 'Open any inquiry form to print or send it as',
    'يظهر فيه رد المعلم وقرار الإدارة تلقائياً. لاتخاذ القرار افتح لوحة': "It shows the teacher's reply and the decision automatically. To decide, open the board",
    'ردّ المعلم – بانتظار القرار': 'Teacher replied – awaiting decision', 'بانتظار رد المعلم': 'Awaiting teacher reply', 'لا توجد مساءلات هنا': 'No inquiries here',
    'ابحث باسم المعلم أو رقم المساءلة': 'Search by teacher name or inquiry number', 'فتح النموذج (طباعة': 'Open form (print',
    'نموذج المساءلة (طباعة': 'Inquiry form (print', 'نموذج المساءلة بعد القرار (طباعة': 'Inquiry form after the decision (print',
    'إرسال PDF': 'Send PDF', 'حفظ PDF': 'Save PDF', 'للمعلم بالبريد': 'Email to teacher', 'إرسال نموذج المساءلة': 'Send the inquiry form',
    'إلى بريد أ.': "to Mr.", 'أُرسل النموذج إلى': 'Form sent to', 'الملف جاهز، اضغط الزر مرة أخرى للمشاركة': 'The file is ready, tap the button again to share',
    'الملف جاهز – اضغط للمشاركة': 'File ready – tap to share', 'تم حفظ الملف، أرفقه في واتساب أو البريد': 'File saved; attach it in WhatsApp or email',
    'تعذر قراءة سجل المساءلات': 'Could not read the inquiry log', 'القرار:': 'Decision:', 'مساءلة': 'inquiry',
    // ===== الزيارات =====
    'زيارة جديدة': 'New visit', 'إنشاء أجندة الشهر': 'Create monthly agenda', 'الجولة اليومية': 'Daily walk-through', 'جولة يدوية': 'Manual walk-through',
    'اختر الفصل والحصة، ويظهر المعلم من الجدول (يمكنك تغييره': 'Choose the class and period; the teacher comes from the timetable (you can change it',
    'اختر الفصل': 'Choose class', 'اختر الحصة': 'Choose period', 'اختر المعلم': 'Choose teacher', 'اختر الفصل والحصة والمعلم': 'Choose the class, period and teacher',
    'تظهر من الجدول، أو اكتبها': 'Comes from the timetable, or type it', 'متابعة للتقييم': 'Continue to evaluation',
    'من الجدول: أ.': 'From timetable: Mr.', 'لا توجد حصة لهذا الفصل في الجدول، اختر المعلم والمادة يدوياً.': 'No period for this class in the timetable; choose the teacher and subject manually.',
    'مقترح جولة': 'Suggested walk-through', 'الأقل زيارة تجوالية مؤخراً': 'least visited recently', 'لا مقترحات': 'No suggestions', 'جولة قصيرة': 'Short walk-through',
    'حفظ الجولة': 'Save walk-through', 'تم حفظ الجولة': 'Walk-through saved', 'حذف هذه الجولة؟': 'Delete this walk-through?', 'تاريخ الجولة': 'Walk-through date',
    'لا توجد جولات مسجلة في هذا اليوم.': 'No walk-throughs recorded on this day.', 'جولات': 'Walk-throughs', 'جولة: الحصة': 'Walk-through: period',
    'إرسال ملاحظات الجولة إلى بريد المعلم؟': "Email the walk-through notes to the teacher?", 'إرسال الملاحظات للمعلم': 'Send notes to teacher',
    'قيّم بنداً واحداً على الأقل': 'Rate at least one item', 'بنود سريعة.': 'quick items.', 'اختر مستوى كل بند أثناء الحصة': 'Choose the level of each item during the lesson',
    'بدء التقييم': 'Start evaluation', 'إكمال التقييم': 'Continue evaluation', 'اعتماد وإنشاء التقرير': 'Approve & create report', 'اعتماد وحفظ': 'Approve & save',
    'تم اعتماد التقييم وإنشاء التقرير': 'Evaluation approved and report created', 'يمكنك تعديل التقييم وإعادة الاعتماد لإنشاء تقرير محدّث': 'You can edit the evaluation and approve again for an updated report',
    'إرسال بالبريد للمعلم': 'Email to teacher', 'أُرسل التقرير إلى': 'Report sent to', 'أُرسل سابقاً للمعلم': 'Already sent to teacher', 'أُبلغ المعلم': 'Teacher notified',
    'إرسال التقرير إلى بريد أ.': 'Email the report to Mr.', 'تقييم زيارة صفية': 'Classroom visit evaluation', 'موضوع الدرس': 'Lesson topic',
    'عنوان الدرس الذي حضرته': 'Title of the lesson you attended', 'نقاط القوة': 'Strengths', 'ما لوحظ ويحتاج تحسيناً': 'Observed – needs improvement',
    'التوصيات وما يجب على المعلم فعله': 'Recommendations for the teacher', 'اكتب التوصيات وما يجب على المعلم فعله': 'Write the recommendations for the teacher',
    'اقتراح الملاحظات والتوصيات من التقييم': 'Suggest notes & recommendations from the ratings', 'قيّم البنود أولاً ثم اضغط الاقتراح': 'Rate the items first, then tap suggest',
    'تمت تعبئة الاقتراح، عدّله بما لاحظته في الحصة': 'Suggestion filled in; adjust it to what you observed', 'سيتم استبدال النصوص الحالية بالاقتراح. متابعة؟': 'The current text will be replaced by the suggestion. Continue?',
    'بنود على الأقل قبل الاعتماد': 'items at least before approval', 'زيارات معتمدة': 'Approved visits', 'ملخص المعلمين': 'Teachers summary',
    'لا توجد زيارات في هذا الشهر. اضغط': 'No visits this month. Tap', 'الزيارة غير موجودة في هذا الشهر.': 'This visit is not in this month.',
    'اكتمل الحد: زيارتان في هذا اليوم': 'Limit reached: two visits on this day', 'الأولى/الأخيرة لا تُزار': 'first/last not visited', 'فيها زيارة لـ': 'has a visit for',
    'تعذّر جدولة': 'Could not schedule', 'أقرب موعد': 'Earliest date', 'إبلاغ قبل أسبوع': 'One week notice', 'لإبلاغ المعلم قبل أسبوع': 'to notify the teacher one week ahead',
    'يُبلَّغ المعلم بالبريد قبل الزيارة بأسبوع': 'The teacher is emailed one week before the visit',
    'الأجندة تضع زيارة رسمية واحدة لكل معلم في الشهر: زيارتان كحد أقصى في اليوم، بدون الحصة الأولى والأخيرة، وبعد أسبوع على الأقل. يُبلَّغ المعلم بالبريد تلقائياً قبل الزيارة بأسبوع.': 'The agenda gives each teacher one formal visit per month: at most two visits a day, never the first or last period, and at least a week ahead. The teacher is emailed automatically a week before.',
    'حذف زيارة أ.': 'Delete visit for Mr.', 'نقل زيارة أ.': 'Move visit for Mr.', 'زيارة': 'Visit', 'الزائر': 'Visitor', 'التقدير': 'Grade', 'الدرجات': 'Scores',
    'متميز': 'Outstanding', 'متقدم': 'Advanced', 'متمكن': 'Proficient', 'يحتاج تحسيناً': 'Needs improvement', 'يحتاج خطة تطوير': 'Needs a development plan',
    'متمكن ويمكن تطويره': 'Proficient, can improve', 'رسمية': 'Formal', 'تجوالية': 'Walk-through', 'تمت': 'Done',
    // ===== التقارير =====
    'تقرير أداء الفترة': 'Period performance report', 'التقرير الأسبوعي': 'Weekly report', 'التقرير الشهري': 'Monthly report',
    'هذا الأسبوع': 'This week', 'الأسبوع الماضي': 'Last week', 'الأسبوع الحالي': 'This week', 'الأسبوع السابق': 'Previous week', 'الأسبوع الذي قبله': 'The week before',
    'هذا الشهر': 'This month', 'الشهر الماضي': 'Last month', 'فترة مخصصة': 'Custom period', 'كل الأيام': 'All days', 'الفترة: من': 'Period: from',
    'المقارنة مع': 'Compared with', 'الفترة السابقة بنفس الطول': 'the previous period of the same length', 'اختر تاريخ البداية والنهاية ثم اضغط': 'Choose start and end dates, then tap',
    'اختر تاريخ بداية ونهاية صحيحين': 'Choose a valid start and end date', 'الأسهم الخضراء تحسّن والحمراء تراجع مقارنة بـ': 'Green arrows mean improvement and red mean decline compared with',
    'أولاً: الملخص العام': '1. Overview', 'ثانياً: الحضور حسب الفصل': '2. Attendance by class', 'ثالثاً: الغياب اليومي': '3. Daily absence',
    'رابعاً: الطلاب الأكثر غياباً': '4. Most absent students', 'خامساً: التزام المعلمين برصد الغياب': '5. Teacher attendance-recording compliance',
    'سادساً: السلوك': '6. Behavior', 'سابعاً: متابعة المعلمين': '7. Teacher follow-up', 'أيام الدراسة المرصودة': 'Recorded school days',
    'نسبة الحضور': 'Attendance rate', 'أيام الغياب': 'Absence days', 'أيام غياب (يوم كامل': 'Absence days (full day', 'غياب عن حصص (طالب/يوم': 'Period absences (student/day',
    'حالات التأخر': 'Late cases', 'أيام فأكثر': 'days or more', 'طلاب غابوا': 'students absent', 'عدد المشكلات': 'Problems', 'المشكلات السلوكية': 'Behavior problems',
    'الطلاب الأكثر مشكلات في الفترة': 'Students with most problems in the period', 'درجات محسومة': 'Points deducted', 'إحالات للموجه/اللجنة': 'Referrals to counselor/committee',
    'حالات مفتوحة': 'Open cases', 'عدد المخالفات': 'Violations', 'مخالفات مرصودة': 'Recorded violations', 'مخالفات المعلمين': 'Teacher violations',
    'اتُّخذ فيها قرار': 'decided', 'التزام المعلمين بالرصد': 'Teacher recording compliance', 'الحصص المرصودة': 'Recorded periods', 'حصص الجدول': 'Timetabled periods',
    'نسبة الالتزام': 'Compliance rate', 'محسوب على': 'counted over', 'يوم رُصد من التطبيق (الأيام المُدخلة من السجل الورقي واليوم الجاري لا تدخل': 'days recorded in the app (paper-log days and today are excluded',
    'مرتب من الأقل متوسطاً، ليبدأ الدعم بمن يحتاجه أكثر.': 'Sorted from the lowest average, so support starts with those who need it most.',
    'لا توجد أيام مرصودة من التطبيق في هذه الفترة': 'No days recorded in the app for this period', 'لا يوجد رصد غياب في هذه الفترة بعد.': 'No attendance recorded in this period yet.',
    'لا يوجد غائبون أو متأخرون مرصودون في هذا اليوم': 'No absent or late students recorded on this day', 'آخر نسبة': 'Latest rate',
    'أُعدّ التقرير آلياً من سجلات الغياب والسلوك ومتابعة المعلمين بتاريخ': 'Report generated automatically from attendance, behavior and teacher follow-up records on',
    'طباعة / حفظ': 'Print / save', 'البيانات الأساسية': 'Basic data', 'التوجيه': 'Guidance', 'يحتاج مراجعة': 'Needs review',
    // ===== تحديث وتثبيت =====
    'اضغط زر المشاركة': 'Tap the Share button', 'في شريط العنوان أعلى الصفحة.': 'in the address bar at the top.', 'إضافة إلى الصفحة الرئيسية': 'Add to Home Screen',
    'إن لم تظهر، مرّر للأسفل أو اضغط': "If you don't see it, scroll down or tap", 'تعديل الإجراءات': 'Edit Actions', 'فتظهر أيقونة التطبيق على الشاشة.': 'and the app icon appears on your screen.',
    'هذا المتصفح لا يدعم إضافة التطبيق. افتح الرابط في': 'This browser cannot add the app. Open the link in', 'انسخ رابط الصفحة.': 'Copy the page link.',
    'افتح Safari والصق الرابط.': 'Open Safari and paste the link.', 'والصق الرابط.': 'and paste the link.', 'أسفل الشاشة (أو زر': 'at the bottom of the screen (or the',
    'مرّر للأسفل واختر': 'Scroll down and choose', 'التثبيت': 'Installation',
    // ===== القفل =====
    'مقفل للحماية': 'Locked for protection', 'اضغط للمتابعة': 'Tap to continue', 'أُقفلت الشاشة بعد 30 دقيقة دون استخدام': 'The screen locked after 30 minutes of no use',
    'اللغة': 'Language', 'أدوات الإدارة': 'Management tools', 'الإدارة': 'Administration', 'البرامج': 'Programs', 'يومي': 'My day', 'طلباتي': 'My requests', 'رصد الطلاب': 'Student records', 'متابعة الطلاب وأولياء الأمور': 'Students & parents follow-up', 'المعلمون: الانضباط والمساءلة': 'Teachers: discipline & inquiries', 'التشغيل اليومي والأداء': 'Daily operations & performance', 'برنامج تمكين': 'Tamkeen program', 'تمكين – روزنامتي': 'Tamkeen – my calendar', 'أنت الآن في': 'You are now in', 'لا حصة ولا مناوبة لك الآن': 'No class or duty for you now', 'انتهت حصصك ومناوباتك لهذا اليوم.': 'Your classes and duties for today are done.', 'جارٍ تجهيز يومك': 'Preparing your day', 'كل مهامي اليوم (تمكين والتكليفات والخطة)': 'All my tasks today (Tamkeen, assignments, plan)', 'تكليفات اليوم': "Today's assignments", 'إجازة نهاية الأسبوع': 'Weekend', 'شاشة العمليات': 'Operations screen', 'الأقسام العلمية': 'Academic departments', 'متابعة النظافة': 'Cleaning follow-up', 'جولة جديدة': 'New round', 'التقارير الدورية': 'Periodic reports', 'جولة يومية': 'Daily round', 'متابعة أسبوعية': 'Weekly check', 'متابعة شهرية': 'Monthly check', 'نظيف': 'Clean', 'يحتاج تحسين': 'Needs improvement', 'غير نظيف': 'Not clean', 'التوقيت الزمني للحصص': 'Class timing', 'التوقيت المعمول به الآن': 'Timing in effect now', 'المعمول به': 'In effect', 'تعديل الأوقات': 'Edit times', 'المتوسط والثانوي': 'Middle & Secondary', 'الابتدائي': 'Primary', 'الحضور والغياب والتأخر': 'Attendance, absence & lateness', 'إشراف الفسح': 'Break supervision', 'قسم اللغة الإنجليزية': 'English Department', 'قسم الرياضيات': 'Mathematics Department', 'قسم العلوم': 'Science Department', 'قسم الهوية': 'Identity Department', 'قسم الحاسب والتقنية': 'Computer & Technology Department', 'قسم البدنية والفنية': 'PE & Art Department', 'الجدول الأسبوعي': 'Weekly timetable', 'حصة أسبوعياً': 'periods/week', 'يوم المعلم الآن': "Teacher's day now", 'المدرسة الآن': 'School now', 'متابعة المعلمين الآن': 'Teachers now', 'ملء الشاشة': 'Full screen', 'لا حصة': 'No class', 'المعلم مستأذن الآن': 'Teacher on leave now', 'النموذج': 'Form', 'إرسال المساءلة': 'Send inquiry',
    'ردّ المعلم – بانتظار قرارك': 'Teacher replied – awaiting your decision', 'بانتظار قرارك': 'Awaiting your decision', 'مغلقة': 'Closed',
    'ابحث في هذه اللوحة باسم طالب أو معلم': 'Search this board by student or teacher name', 'عن حصة': 'From a period', 'غياب كامل': 'Full-day absence',
    'تنبيه شفهي': 'Verbal warning', 'قبول العذر': 'Excuse accepted', 'حسم من الراتب': 'Salary deduction', 'حسب اللائحة': 'Per regulations',
    'إحالة للموجه الطلابي': 'Referred to counselor', 'متابعة مستمرة (تبقى الحالة مفتوحة)': 'Ongoing follow-up (case stays open)',
    'بانتظار القرار': 'Awaiting decision',
    'اختر المعلم والتاريخ والحصة': 'Choose the teacher, date and period', 'اختر المعلم والتاريخ': 'Choose the teacher and date', '، راجعها ثم اضغط إرسال.': ', review it and tap send.',
    'إرسال المساءلة للمعلم': 'Send the inquiry to the teacher', 'أُرسلت للمعلم': 'Sent to teacher', 'بدون تغيير': 'No change', 'قد يستغرق': 'may take',
    'لم تُرصد': 'not recorded', 'التقرير': 'Report', 'المقترح': 'Suggested', 'أُضيفت': 'Added', 'التأخر': 'Lateness', 'إجراء': 'Action', 'بنداً': 'items',
    'تقرير': 'Report', 'ثانية': 'seconds', 'قرار': 'Decision', 'قيّم': 'Rate', 'دخول': 'Sign in', 'طباعة نموذج المساءلة أو إرساله': 'Print or send the inquiry form',
    'بعد رد المعلم وقرار الإدارة': "after the teacher's reply and the decision", 'مساءلة مفتوحة': 'Open inquiry', 'لا يوجد': 'None', 'نعم': 'Yes', 'لا': 'No'
  };
  // تنظيف مفتاح خاطئ محتمل
  Object.keys(D).forEach(function (k) { if (!k || /^\s*$/.test(k)) delete D[k]; });
  var AR = /[؀-ۿ]/;
  var keys = Object.keys(D).sort(function (a, b) { return b.length - a.length; });
  var esc = function (s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); };
  var RE = new RegExp('(^|[^\\u0600-\\u06FF])(' + keys.map(esc).join('|') + ')(?![\\u0600-\\u06FF])', 'g');
  function tr(s) {
    if (lang !== 'en' || !s || !AR.test(s)) return s;
    s = s.replace(/[\u2192\u2190]/g, function (c) { return c === '\u2192' ? '\u2190' : '\u2192'; }); // اتجاه الأسهم
    var t = s.trim();
    if (D.hasOwnProperty(t)) return s.replace(t, D[t]);
    if (s.length > 160) return s; // نصوص طويلة (رسائل أولياء الأمور، أوصاف) تبقى كما هي
    return s.replace(RE, function (m, pre, k) { return pre + D[k]; });
  }
  var SKIP = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, INPUT: 1, CODE: 1 };
  // خلايا البيانات: تُترجم فقط إذا كانت القيمة كلها مصطلحاً معروفاً (مثل الحالة)، حتى لا تختلط العربية بالإنجليزية
  var LEAD = /^[^\u0600-\u06FFA-Za-z0-9]+/;
  function exactOnly(el) { for (var e = el; e && e.nodeType === 1; e = e.parentNode) { if (e.tagName === 'TD' || (e.classList && e.classList.contains('kvv'))) return true; if (e.tagName === 'TABLE' || e.id === 'app') return false; } return false; }
  function trExact(s) {
    if (lang !== 'en' || !s || !AR.test(s)) return s;
    var t = s.trim(), lead = (t.match(LEAD) || [''])[0], core = t.slice(lead.length).trim();
    if (D.hasOwnProperty(core)) return s.replace(t, lead + D[core]);
    return s;
  }
  function skip(el) {
    for (var e = el; e && e.nodeType === 1; e = e.parentNode) {
      if (SKIP[e.tagName] || (e.classList && (e.classList.contains('mdoc') || e.classList.contains('rep') || e.classList.contains('notr')))) return true;
    }
    return false;
  }
  var ATTRS = ['placeholder', 'title', 'aria-label', 'data-label'];
  function skipA(el) { for (var e = el; e && e.nodeType === 1; e = e.parentNode) if (e.classList && (e.classList.contains('mdoc') || e.classList.contains('rep') || e.classList.contains('notr'))) return true; return false; }
  function trAttrs(el) { if (skipA(el)) return; ATTRS.forEach(function (a) { var v = el.getAttribute && el.getAttribute(a); if (v && AR.test(v)) { var t = tr(v); if (t !== v) el.setAttribute(a, t); } }); }
  function trNode(n) {
    if (n.nodeType === 3) {
      if (n.parentNode && !skip(n.parentNode)) { var v = exactOnly(n.parentNode) ? trExact(n.nodeValue) : tr(n.nodeValue); if (v !== n.nodeValue) n.nodeValue = v; }
      return;
    }
    if (n.nodeType !== 1) return;
    trAttrs(n);
    if (skip(n)) return;
    if (n.tagName === 'OPTION' || n.tagName === 'SELECT') { /* النص داخل الخيارات عقد نصية تُعالج أدناه */ }
    var w = document.createTreeWalker(n, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, null), x;
    while ((x = w.nextNode())) {
      if (x.nodeType === 3) { if (!skip(x.parentNode)) { var v2 = exactOnly(x.parentNode) ? trExact(x.nodeValue) : tr(x.nodeValue); if (v2 !== x.nodeValue) x.nodeValue = v2; } }
      else trAttrs(x);
    }
  }
  window.AMJAD_I18N = {
    lang: lang, tr: tr,
    set: function (l) { try { LS.setItem('amjad_lang', JSON.stringify(l === 'en' ? 'en' : 'ar')); } catch (e) {} location.reload(); }
  };
  var root = document.documentElement;
  root.lang = lang; root.dir = lang === 'en' ? 'ltr' : 'rtl';
  if (lang !== 'en') return;
  root.classList.add('en');
  ['confirm', 'alert', 'prompt'].forEach(function (f) { var o = window[f]; if (o) window[f] = function (m, d) { return o.call(window, tr(String(m == null ? '' : m)), d); }; });
  var start = function () {
    document.title = 'Al-Amjad International Schools Administration';
    trNode(document.body);
    new MutationObserver(function (ms) {
      ms.forEach(function (m) {
        if (m.type === 'characterData') { trNode(m.target); return; }
        if (m.type === 'attributes') { trNode(m.target); return; }
        m.addedNodes.forEach(trNode);
      });
    }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
