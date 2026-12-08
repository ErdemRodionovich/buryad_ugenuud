import { useI18n } from './I18nContext'
import './styles.css'

export function notificationMessage(notification, t) {
  if (notification.type === 'new-polls') {
    const values = { count: notification.count, language: notification.languageName }
    return notification.count === 1
      ? t('One new poll since your last notification in {language}', values)
      : t('{count} new polls since your last notification in {language}', values)
  }
  if (notification.type === 'new-comment') {
    return t('New comment on {poll}', { poll: notification.pollQuestion })
  }
  if (notification.type === 'poll-closed') {
    return t('Your poll closed: {poll}', { poll: notification.pollQuestion })
  }
  if (notification.type === 'translation-saved') {
    return t('A translation was saved from your poll: {poll}', {
      poll: notification.pollQuestion
    })
  }
  if (notification.type === 'role-change') {
    return t(
      notification.enabled
        ? 'Your language role was granted: {role}'
        : 'Your language role was removed: {role}',
      {
        role: t(notification.role)
      }
    )
  }
  if (notification.type === 'device-change') {
    return t(notification.enabled ? 'Device paired: {device}' : 'Device access revoked: {device}', {
      device: notification.deviceName
    })
  }
  return ''
}

export function Notifications({ items, onMarkAllRead, onOpen }) {
  const { locale, t } = useI18n()
  const hasUnread = items.some((item) => !item.read)

  return (
    <section className='notifications-panel'>
      <div className='section-heading'>
        <div>
          <p className='eyebrow'>{t('Notifications')}</p>
          <h2>{t('Your notifications')}</h2>
        </div>
        <button className='quiet' type='button' disabled={!hasUnread} onClick={onMarkAllRead}>
          {t('Mark all as read')}
        </button>
      </div>
      {items.length === 0 ? (
        <p className='empty'>{t('No notifications yet.')}</p>
      ) : (
        <div className='notification-list'>
          {items.map((item) => (
            <button
              className={`notification-item ${item.read ? '' : 'unread'}`}
              key={item.id}
              type='button'
              onClick={() => onOpen(item)}
            >
              <span className='notification-message'>{notificationMessage(item, t)}</span>
              {item.type === 'new-comment' && (
                <span className='notification-detail'>
                  {item.commentAuthor}: {item.commentText}
                </span>
              )}
              {item.languageName && item.type !== 'new-polls' && (
                <span className='notification-detail'>{item.languageName}</span>
              )}
              <time dateTime={new Date(item.createdAt).toISOString()}>
                {new Date(item.createdAt).toLocaleString(
                  locale === 'ru' ? 'ru-RU' : locale === 'bua' ? 'bua-RU' : 'en-US'
                )}
              </time>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
