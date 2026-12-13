const notifier = require('node-notifier');

/**
 * Показывает системное уведомление
 */
function showNotification(title, message, isWarning = false) {
  try {
    notifier.notify({
      title: title,
      message: message,
      sound: isWarning,
      wait: false,
      timeout: 10,
    });
  } catch (error) {
    console.log(`[Уведомление] ${title}: ${message}`);
  }
}

module.exports = { showNotification };
