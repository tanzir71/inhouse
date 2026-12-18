"""Server-side permission decisions. Set INHOUSE_URL and INHOUSE_APP_KEY."""
import http.client
import json
import os
from urllib.parse import urlsplit


def can(person, action, *, place=None, amount=0, record=None):
    connection = None
    try:
        url = urlsplit(os.environ["INHOUSE_URL"])
        key = os.environ["INHOUSE_APP_KEY"]
        if not key or url.scheme != "https" or not url.hostname or url.username or url.password or url.query or url.fragment:
            return False
        observe = os.environ.get("INHOUSE_LOG_ONLY") == "1"
        data = json.dumps(dict(person=person, action=action, place=place,
                               amount=amount, record=record or {}, log_only=observe))
        connection = http.client.HTTPSConnection(url.hostname, url.port or 443, timeout=3)
        connection.request("POST", url.path.rstrip("/") + "/api/can", body=data,
                           headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"})
        reply = connection.getresponse()
        if reply.status != 200:
            return False
        answer = json.loads(reply.read(4096))
        return (isinstance(answer, dict) and answer.get("ok") is True
                and isinstance(answer.get("allowed"), bool)
                and (answer["allowed"] or (observe and answer.get("log_only") is True)))
    except (KeyError, ValueError, OSError, http.client.HTTPException, TypeError, OverflowError):
        return False
    finally:
        if connection:
            connection.close()
