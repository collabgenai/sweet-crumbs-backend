# Sweet Crumbs Bakery - Environment Variables
# Copy this to .env and fill in your values

# Server
PORT=5000
NODE_ENV=development

# PostgreSQL Database
DATABASE_URL=postgresql://username:password@localhost:5432/sweet_crumbs_db

# JWT Secret (generate a long random string)
JWT_SECRET=your_super_secret_jwt_key_here_make_it_long_and_random
JWT_EXPIRES_IN=7d

# Frontend URL (for CORS)
FRONTEND_URL=http://localhost:3000

# Anthropic API (for AI Support Assistant)
ANTHROPIC_API_KEY=your_anthropic_api_key_here
