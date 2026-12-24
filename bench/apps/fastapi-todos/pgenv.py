import os, sys
from urllib.parse import urlparse
u = urlparse(os.environ["DATABASE_URL"])
os.environ.update(POSTGRES_DB=u.path[1:], POSTGRES_HOST=f"{u.hostname}:{u.port}", POSTGRES_USER=u.username, POSTGRES_PASSWORD=u.password,
    JWT_SECRET_KEY="practice" * 5, CORS_ORIGINS="http://localhost:8080", FRONT_END_BASE_URL="http://localhost:8080", PYTHONPATH="todos")
os.execvp(sys.argv[1], sys.argv[1:])
