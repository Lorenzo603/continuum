# Steps to Sync Prod DB in dev/local


1. Remove `continuum_dev` in Prod and run this on the Prod db, no connections must be active to the continuum_dev database before running this script
```CREATE DATABASE continuum_dev TEMPLATE continuum;```

2. Run usual VPS backup scripts
3. Download backups
```scp ...```

4. Remove and recreate `continuum_dev` db in local
5. Restore data to `continuum_dev` local
- When using DBeaver select `Plain` for a `.sql` file coming from the backups. then clean it for Dbeaver ```grep -v '\\restrict\|\\unrestrict' continuum_dev.sql > continuum_dev_clean.sql```. Then restore the cleaned file.


6. Update original clerk PROD user id to Clerk DEV user id.
```
UPDATE continuum_dev.public.workspaces SET user_id = 'NEW_USER_ID' WHERE user_id = 'ORIGINAL_USER_ID';
UPDATE continuum_dev.public.streams    SET user_id = 'NEW_USER_ID' WHERE user_id = 'ORIGINAL_USER_ID';
UPDATE continuum_dev.public.cards      SET user_id = 'NEW_USER_ID' WHERE user_id = 'ORIGINAL_USER_ID';
UPDATE continuum_dev.public.settings   SET user_id = 'NEW_USER_ID' WHERE user_id = 'ORIGINAL_USER_ID';
```
