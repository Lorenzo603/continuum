### Recommended workflow before every production migration

 ```bash
   # 1. Back up prod first (always)
   pg_dump "$PROD_DATABASE_URL" > "backup_$(date +%Y%m%d_%H%M%S).sql"

   # 2. Review what will run — look at the generated SQL before applying
   cat drizzle/pg/0001_your_migration.sql

   # 3. Run against prod
   DATABASE_URL="postgresql://..." npx drizzle-kit migrate
 ```