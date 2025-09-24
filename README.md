# 📌 USOF Backend

## 🔎 Short Description
USOF Backend is an API for a future Q&A site for programmers, similar to StackOverflow.

The service allows:
- user registration, login/logout, password recovery;
- creating posts, editing, deleting, likes and comments;
- category management;
- admin panel with CRUD operations on all entities (users, posts, categories, comments, likes);
- separation of user and admin roles.

The architecture is built according to the MVC pattern using Node.js, Express and MySQL. The code is written in compliance with the principles of OOP and SOLID.

## Screenshots
![Register request](docs/screenshots/auth-register.png)
![Login](docs/screenshots/auth-login.png)
![Create post](docs/screenshots/create-post.png)
![Post-list](docs/screenshots/post-list.png)

## ⚙️ Requirements and Dependencies
### System requirements
- Node.js v18+
- MySQL v8+
- runtime: express@^5, mysql2, jsonwebtoken, bcrypt, multer, nodemailer, express-validator, dotenv
- dev: nodemon

### Dependencies (package.json)
- express – web framework
- mysql2 – MySQL driver
- sequelize or custom query builder (depending on the implementation in your code)
- bcrypt – password hashing
- jsonwebtoken – authorization
- multer – image upload
- nodemailer – for password recovery
- dev dependencies: nodemon, eslint

## ▶️ How to Run

### ⚙️ Installation:
1. Clone the repository:
<pre>git clone <https://github.com/vinstq/USOF-backend.git></pre>

2. Change to the project directory:
<pre>cd USOF-backend</pre>
    
3. Install dependencies:
<pre>npm install</pre>

### Database Setup:
1. 
    <pre>npm run db:reset</pre>

2. Start the server:
<pre>npm run dev</pre>

3. The API will be available at:
<pre>http://localhost:3000/api</pre>

## 🗂 Documentation of Progress (CBL Stages)
### Engage
- Analysis of the task, formation of understanding of the goals.
- The main idea: to create a platform for knowledge exchange.

### Investigate
- Examples of Q&A systems (StackOverflow) were studied.
- Technologies selected: Node.js + Express + MySQL.
- Required entities were identified: User, Post, Category, Comment, Like.

### Act: Basic
- Authentication (JWT) implemented.
- CRUD for users, posts, categories, comments, likes.
- User/admin roles.
- Error handling.

### Act: Creative
- Added sorting of posts (by likes, date).
- Filtering by category, date, status.
- Additional features (e.g., "favorite" or email notification).

 ## 🔐Roles & Permissions
- user: basic CRUD within own resources (posts/comments/likes), sees only active posts of others and inactive ones.
- admin: full CRUD over everything, sees inactive too, can change content status, manage users/categories/etc.


## 🧰Entities
- User: login, password (bcrypt), email, avatar, rating, role.
- Post: title, content, categories, status (active/inactive).
- Category: title, description.
- Comment: content, status.
- Like: type (like/dislike).

## ⚙️Application algorithm (Document → algorithm)
- Auth flow: register → email confirmation → login → JWT in the header → logout puts the token in the blacklist.
- Role-based access: middleware checks JWT and role; the user edits only his resources, the admin - all.
- Posts list: SQL is built with filters (categories/dates/status), sorting (likes/date), pagination.
- Likes: single like/dislike per target, aggregates are counted in the query.
- Status locking: content is translated into inactive (hidden from lists for regular users), available to the admin.

## 🧪Error Handling
- JSON-відповіді з кодами HTTP (400, 401, 403, 404, 500).

## ✅ Conclusion
This project is the basis for the future Q&A platform. The documentation allows you to quickly deploy the project on a new machine, understand the architecture and logic, and also demonstrates the progress of the phased work.