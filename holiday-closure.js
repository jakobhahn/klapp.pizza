(function (root, factory) {
  'use strict';
  var closure = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = closure;
  } else {
    root.JoschiHolidayClosure = closure;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var firstClosedDate = '2026-12-20';
  var lastClosedDate = '2027-01-05';

  function isClosed(date) {
    return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      date >= firstClosedDate && date <= lastClosedDate;
  }

  function shouldShowNotice(now) {
    var parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Berlin',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(now || new Date());
    var values = {};
    for (var i = 0; i < parts.length; i++) {
      values[parts[i].type] = parts[i].value;
    }
    return [values.year, values.month, values.day].join('-') <= lastClosedDate;
  }

  return { isClosed: isClosed, shouldShowNotice: shouldShowNotice };
});
