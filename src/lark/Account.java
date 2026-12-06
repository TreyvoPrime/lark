package lark;

import java.awt.Desktop;
import java.io.IOException;
import java.net.URI;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

/**
 * Thin Java bridge for Lark Account, Sync, and Friends.
 * Delegates credential storage, PKCE auth, sync schema/merge, and API transport to Rust (`lark-native`).
 */
final class Account implements AutoCloseable {
    private final Settings settings;
    private final Share share;
    private final ScheduledExecutorService scheduler = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "lark-account-sync");
        t.setDaemon(true);
        return t;
    });
    private ScheduledFuture<?> pendingSync;
    private final Object syncLock = new Object();

    Account(Settings settings, Share share) {
        this.settings = settings;
        this.share = share;
    }

    /** Schedules a debounced background sync push after a local preference change. Never blocks editor/IDE. */
    void scheduleDebouncedSync() {
        synchronized (syncLock) {
            if (pendingSync != null) {
                pendingSync.cancel(false);
            }
            pendingSync = scheduler.schedule(() -> {
                try {
                    Json.Obj payload = new Json.Obj().put("localSettings", settings.toPublicObj());
                    RustBridge.get().callAccountRpc("account.syncPush", payload, 15);
                } catch (Exception ignored) {
                    // Offline-first: never surface background sync exceptions to the editor.
                }
            }, 1500, TimeUnit.MILLISECONDS);
        }
    }

    Json.Obj handle(String op, Json.Obj body) throws IOException {
        Json.Obj req = body != null ? body : new Json.Obj();
        // Attach current local settings snapshot for sync/auth operations.
        if (op.equals("account.register")
                || op.equals("account.login")
                || op.equals("account.oauthComplete")
                || op.equals("account.oauthPoll")
                || op.equals("account.syncNow")
                || op.equals("account.syncPush")
                || op.equals("account.syncFirstTime")
                || op.equals("account.syncExport")) {
            req.put("localSettings", settings.toPublicObj());
        }

        if (op.equals("account.oauthBrowser")) {
            Json.Obj start = RustBridge.get().callAccountRpc("account.oauthStart", req, 10);
            if (!start.bool("ok")) {
                int code = (int) start.longVal("status");
                if (code < 400 || code > 599) code = 503;
                throw new RequestFail(code, start.str("error", "Could not reach the Lark Account server."));
            }
            String authUrl = start.str("authorizeUrl", "");
            if (!authUrl.isBlank() && Desktop.isDesktopSupported()) {
                try {
                    Desktop.getDesktop().browse(URI.create(authUrl));
                } catch (Exception ignored) {}
            }
            return start;
        }

        if (op.equals("friends.shareInvite")) {
            try {
                Json.Obj inv = share.inviteForFriend();
                req.put("sessionId", inv.str("sessionId", ""));
                req.put("sessionName", inv.str("sessionName", "Lark Share"));
                req.put("invitation", inv.str("invitation", ""));
            } catch (RuntimeException re) {
                throw re;
            } catch (Exception e) {
                throw new IOException(e.getMessage(), e);
            }
        }

        Json.Obj res = RustBridge.get().callAccountRpc(op, req, 15);
        if (!res.bool("ok")) {
            int code = (int) res.longVal("status");
            if (code < 400 || code > 599) code = 502;
            throw new RequestFail(code, res.str("error", "Account request failed."));
        }

        // Apply remote merged settings if sync returned updated portable preferences.
        Json.Obj applied = res.obj("appliedSettings");
        if (applied != null) {
            applyPortableSettings(applied);
        }
        Json.Obj restored = res.obj("restoredSettings");
        if (restored != null) {
            applyPortableSettings(restored);
        }
        if (op.equals("account.profileUpdate")) {
            Json.Obj prof = res.obj("profile");
            if (prof != null) {
                String dn = prof.str("displayName", "");
                String ba = prof.str("birdAvatar", "");
                boolean changed = false;
                if (!dn.isBlank() && !dn.equals(settings.shareDisplayName)) {
                    settings.shareDisplayName = dn;
                    changed = true;
                }
                if (!ba.isBlank() && !ba.equals(settings.shareBird)) {
                    settings.shareBird = ba;
                    changed = true;
                }
                if (changed) settings.save();
            }
        }
        return res;
    }

    private void applyPortableSettings(Json.Obj portable) throws IOException {
        synchronized (settings) {
            settings.applyJsonObj(portable, false);
            settings.save();
        }
    }

    @Override
    public void close() {
        scheduler.shutdownNow();
    }
}
