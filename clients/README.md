# Ask Access from an existing app

Use these clients on your backend. Keep the current sign-in and match each signed-in account to its Inhouse person ID. In Access, open **Add to an app**, select the actions this server can ask about and save its private app key. One key per application lets you stop a single integration.

Set `INHOUSE_URL` to the HTTPS base address of your installation, including any path prefix. Put `INHOUSE_APP_KEY` in your server's secret store. Keep both out of browser code. Use Node 20+, Python 3.10+ or PHP 8.2+ with cURL.

## Protect each endpoint

Choose a fixed action from **Access → Actions** in your server code. Use the current authenticated account, the record from your database, its place ID and its amount in the smallest currency unit. Never take these values or the action from an untrusted form. A decision checks permission only. Your app still needs its own confirmations and transaction checks. Call the Inhouse action itself for any change to Inhouse records.

```js
import {can} from './inhouse.mjs'
if (!await can(user.id, 'parcels.list_orders', {place: hub.id})) {
  return response.sendStatus(403)
}
```

```python
from inhouse import can
if not can(user.id, "parcels.list_orders", place=hub.id):
    return "Access denied", 403
```

```php
require_once 'inhouse.php';
if (!\InhouseClient\can($personId, 'parcels.list_orders', ['place'=>$hubId])) {
    http_response_code(403);
    exit;
}
```

For a rider, include `record.rider_id`. For a person on a route, include `record.person_id`. Decisions involving a second person need the original actor in `made_by`, `held_by`, `typed_by`, `asked_by` or `about_id` as appropriate. An action above an approval limit returns false. When the server is unreachable or the key is revoked the clients return false.

## Roll out with existing controls

Keep every existing authorization check in place. With `INHOUSE_LOG_ONLY=1` the clients return true for valid logged decisions, including denials. Failed requests still return false. Inspect **Log** for each attempted action. Compare with the expected decisions for your team, including a wrong workplace, missing grant, disabled person, expired grant and a closed key. Remove that variable to enforce the decisions. Recheck access at the time of each operation. Use **Add to an app → Stop key** to disconnect.
