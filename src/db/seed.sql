SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

TRUNCATE TABLE tokens;
TRUNCATE TABLE likes;
TRUNCATE TABLE comments;
TRUNCATE TABLE post_categories;
TRUNCATE TABLE posts;
TRUNCATE TABLE categories;
TRUNCATE TABLE users;

SET FOREIGN_KEY_CHECKS = 1;

INSERT INTO users (id, login, password_hash, full_name, email, email_confirmed, avatar, rating, role, created_at, updated_at) VALUES
(1, 'admin',   '$2b$10$adminadminadminadminadminadmiNAf5dY9fQwK2Xo7vE7cOq', 'System Admin', 'admin@example.com', 1, NULL, 0, 'admin', NOW(), NOW()),
(2, 'alice',   '$2b$10$alicealicealicealicealicealiCEp8m1L0t3iZ7wUe.7kQ5u', 'Alice Johnson', 'alice@example.com', 1, NULL, 0, 'user',  NOW(), NOW()),
(3, 'bob',     '$2b$10$bobBobbobBobbobBobbobBoBAx4w1gk6B2Qp5r9Uu9tMVm6',    'Bob Smith',     'bob@example.com',   1, NULL, 0, 'user',  NOW(), NOW()),
(4, 'carol',   '$2b$10$carolcarolcarolcarolcarolcAROL1o3u2s9QxwHfL8g2y',   'Carol White',   'carol@example.com', 0, NULL, 0, 'user',  NOW(), NOW()),
(5, 'david',   '$2b$10$daviddaviddaviddaviddavidDAVIDk7q5p0Zb2Yv8Nx1fW',    'David Brown',   'david@example.com', 1, NULL, 0, 'user',  NOW(), NOW());

INSERT INTO categories (id, title, description) VALUES
(1, 'JavaScript', 'Все про JS: синтаксис, фреймворки, інструменти.'),
(2, 'Databases',  'Моделювання даних, SQL/NoSQL, оптимізація.'),
(3, 'Backend',    'Серверна розробка, архітектури, безпека.'),
(4, 'DevOps',     'CI/CD, інфраструктура, моніторинг.'),
(5, 'Testing',    'Стратегії тестування, інструменти, практики.');

INSERT INTO posts (id, author_id, title, content, status, published_at, updated_at) VALUES
(1, 2, 'Як працює Event Loop у Node.js?', 'Пояснення циклу подій з прикладами…', 'active',   NOW(), NOW()),
(2, 3, 'Нормалізація БД: 1NF → 3NF',       'Коротко про форми нормалізації…',     'active',   NOW(), NOW()),
(3, 2, 'JWT найкращі практики',            'Зберігання, термін дії, оновлення…',  'inactive', NOW(), NOW()),
(4, 5, 'CI/CD для Express-проєктів',       'Приклад GitHub Actions + Render…',    'active',   NOW(), NOW()),
(5, 3, 'Юніт-тести без болю',              'Як писати малі та швидкі тести…',     'inactive', NOW(), NOW());

INSERT INTO post_categories (post_id, category_id) VALUES
(1, 1), (1, 3),
(2, 2),
(3, 3),
(4, 4), (4, 3),
(5, 5);

INSERT INTO comments (id, post_id, author_id, content, status, published_at, updated_at) VALUES
(1, 1, 3, 'Гарне пояснення, дякую!',                         'active',   NOW(), NOW()),
(2, 1, 5, 'А як щодо прикладу з setImmediate?',              'active',   NOW(), NOW()),
(3, 2, 2, 'Можна ще згадати про BCNF для повноти.',          'active',   NOW(), NOW()),
(4, 3, 5, 'Чому post inactive? Чекаю на оновлення статті.',  'inactive', NOW(), NOW()),
(5, 4, 4, 'Додайте, будь ласка, приклад workflow-файлу.',    'active',   NOW(), NOW());

INSERT INTO likes (id, author_id, target_type, target_id, type, created_at) VALUES
(1, 3, 'post', 1, 'like',    NOW()),  
(2, 5, 'post', 1, 'like',    NOW()),  
(3, 4, 'post', 1, 'dislike', NOW()),  
(4, 2, 'post', 2, 'like',    NOW()),  
(5, 5, 'post', 2, 'like',    NOW()),  
(6, 2, 'post', 3, 'like',    NOW()),  
(7, 3, 'post', 4, 'like',    NOW()),
(8, 4, 'post', 4, 'like',    NOW()),
(9, 5, 'post', 5, 'dislike', NOW()),

(10, 2, 'comment', 1, 'like',    NOW()),  
(11, 5, 'comment', 1, 'like',    NOW()),
(12, 3, 'comment', 2, 'dislike', NOW()),
(13, 2, 'comment', 3, 'like',    NOW()),
(14, 3, 'comment', 5, 'like',    NOW());

INSERT INTO tokens (id, user_id, purpose, token, expires_at, used, created_at) VALUES
(1, 4, 'email_confirm',  'confirm-token-carol-123',  DATE_ADD(NOW(), INTERVAL 7 DAY), 0, NOW()),
(2, 2, 'password_reset', 'reset-token-alice-456',    DATE_ADD(NOW(), INTERVAL 1 DAY), 0, NOW());