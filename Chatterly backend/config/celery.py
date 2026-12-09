import os

from celery import Celery

os.environ.setdefault(
    "DJANGO_SETTINGS_MODULE",
    "config.settings",
)

app = Celery("chatterly")

app.config_from_object(
    "django.conf:settings",
    namespace="CELERY",
)

app.autodiscover_tasks()





# SELECT version();

# CREATE USER chatterly_user WITH PASSWORD '@AkinDepo1';

# CREATE DATABASE chatterly_db
#     OWNER chatterly_user
#     ENCODING 'UTF8'
#     LC_COLLATE 'C'
#     LC_CTYPE 'C'
#     TEMPLATE template0;

# GRANT ALL PRIVILEGES ON DATABASE chatterly_db TO chatterly_user;

# \c chatterly_db
# GRANT ALL ON SCHEMA public TO chatterly_user;
# ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO chatterly_user;
# ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO chatterly_user;
# \q