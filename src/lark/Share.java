package lark;

import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.List;
import java.nio.charset.StandardCharsets;
import java.util.Base64;

/** Loopback-only control bridge; peer credentials never reach the browser or disk. */
final class Share implements AutoCloseable {
    private final Projects projects;
    private final Settings settings;
    private ShareSession hosting;
    private ShareTransport transport;
    private ShareBluetooth bluetooth;
    private ShareDiscovery discovery;
    private ShareRelay relay;
    private ShareCrypto relayCrypto;
    private Thread relayWorker;
    private volatile String relayError = "";
    private volatile String relayState = "DISCONNECTED";
    private volatile Thread initializationThread;
    private volatile long relayStarted, relayLastConnected;
    private volatile long relayStartupDuration, relayLatency = -1;
    private volatile int relayAttempts;
    private final java.util.ArrayDeque<String> relayLog = new java.util.ArrayDeque<>();
    private String loggedRelayState = "";
    private final Object initializationLock = new Object();
    private java.util.concurrent.CompletableFuture<Json.Obj> initialization;
    private String initializationRequest;
    private InetAddress bindAddress;
    private String discoveryError = "";
    private Json.Obj target, hostInvitation;
    private String device, credential, projectId, reviewed;
    private String connection = "Disconnected";
    private boolean avatarDirty;
    private ShareCode codes;
    /** Random per-run client key so a host can keep a denied computer blocked and refuse duplicate requests. */
    private final String client = ShareSession.token();
    private final java.util.Map<String, Object[]> nearbySeen = new java.util.LinkedHashMap<>(); // id -> {card, lastSeenMs}
    private final java.util.Set<String> deniedSessions = new java.util.HashSet<>();

    Share(Projects projects, Settings settings) { this.projects = projects; this.settings = settings; }

    Json.Obj control(Json.Obj body) throws Exception {
        if ("bluetooth-discover".equals(body.str("action", ""))) return ShareSession.ok().put("devices", ShareBluetooth.discover());
        if ("bluetooth-pair".equals(body.str("action", ""))) { ShareBluetooth.pair(body.str("address", "")); return ShareSession.ok(); }
        if ("bluetooth-settings".equals(body.str("action", ""))) {
            if (!System.getProperty("os.name", "").toLowerCase().contains("windows")) throw new RequestFail(503, "Bluetooth settings are available on Windows only.");
            new ProcessBuilder("rundll32.exe", "url.dll,FileProtocolHandler", "ms-settings:bluetooth").start();
            return ShareSession.ok();
        }
        if ("relay-wake".equals(body.str("action", ""))) {
            String url = settings.shareRelayUrl == null ? "" : settings.shareRelayUrl.trim();
            if (!url.isBlank()) ShareRelay.wake(url);
            return ShareSession.ok();
        }
        if ("relay-progress".equals(body.str("action", ""))) return relayProgress();
        if ("relay-cancel".equals(body.str("action", ""))) {
            Thread thread = initializationThread;
            if (thread != null) thread.interrupt();
            return ShareSession.ok();
        }
        if ("host".equals(body.str("action", "")) || "join".equals(body.str("action", ""))) {
            java.util.concurrent.CompletableFuture<Json.Obj> future; boolean owner = false;
            synchronized (initializationLock) {
                if (initialization == null) { initialization = new java.util.concurrent.CompletableFuture<>(); initializationRequest = body.write(); owner = true; }
                else if (!initializationRequest.equals(body.write())) throw new RequestFail(409, "A different Share connection is already starting.");
                future = initialization;
            }
            if (!owner) {
                try { return future.get(); }
                catch (java.util.concurrent.ExecutionException e) { if (e.getCause() instanceof Exception cause) throw cause; throw new IllegalStateException("Share connection failed.", e.getCause()); }
            }
            try { Json.Obj result = controlLocked(body); future.complete(result); return result; }
            catch (Exception e) { future.completeExceptionally(e); throw e; }
            catch (Error e) { future.completeExceptionally(e); throw e; }
            finally { synchronized (initializationLock) { if (initialization == future) { initialization = null; initializationRequest = null; } } }
        }
        if ("nearby".equals(body.str("action", "status"))) {
            // The LAN scan takes about 2 s and the Nearby page repeats it every few seconds. Running it outside the
            // lock keeps the host's own edits, status polls and approvals from stalling while the list is open.
            String address = body.str("address", "");
            if (!address.isBlank()) return ShareSession.ok().put("sessions", ShareDiscovery.nearby(ShareTransport.lanAddress(address)));
            // Search every LAN adapter at once (wired, Wi-Fi, ...) so a host on Ethernet is found even if
            // the first adapter is Wi-Fi or a virtual Hyper-V/VirtualBox adapter.
            return ShareSession.ok().put("sessions", nearbyCards(nearbyAll(), System.currentTimeMillis()));
        }
        return controlLocked(body);
    }
    private synchronized Json.Obj controlLocked(Json.Obj body) throws Exception {
        String action = body.str("action", "status");
        switch (action) {
            case "interfaces" -> {
                Json.Arr addresses = new Json.Arr();
                addresses.add(new Json.Obj().put("address", "127.0.0.1"));
                Mobile.lanInterfaces().forEach(nif -> addresses.add(new Json.Obj().put("address", nif[0]).put("name", nif[1])));
                return ShareSession.ok().put("addresses", addresses);
            }
            case "relay-settings" -> {
                if (hosting != null || target != null) throw new RequestFail(409, "Leave or end the current Share session before changing its connection.");
                String url = body.str("url", "").trim();
                if (!url.isBlank()) {
                    try {
                        String normalized = ShareRelay.validate(url);
                        url = normalized.substring(0, normalized.length() - "/v1/rooms/".length());
                    } catch (Exception e) { throw new RequestFail(400, "Enter a valid HTTPS relay address."); }
                }
                settings.shareRelayUrl = url; settings.save();
                return status();
            }
            case "relay-retry" -> {
                if (hosting == null || relay == null) throw new RequestFail(409, "No relay host session to reconnect.");
                if (relayWorker == null || !relayWorker.isAlive()) {
                    ShareRelay active = relay; ShareSession session = hosting;
                    relayState = "RECONNECTING"; relayAttempts = 0;
                    relayWorker = ShareTransport.daemon("lark-share-relay-host").newThread(() -> relayLoop(active, session)); relayWorker.start();
                }
                return status();
            }
            case "host" -> {
                if (hosting != null || target != null) throw new RequestFail(409, "End or leave your current Share session first.");
                boolean useBluetooth = body.str("connection", "").equals("bluetooth");
                String relayUrl = useBluetooth ? "" : (settings.shareRelayUrl == null ? "" : settings.shareRelayUrl.trim());
                String requestedAddress = body.str("address", "");
                if (useBluetooth) requestedAddress = "127.0.0.1";
                if (requestedAddress.isBlank()) {
                    requestedAddress = relayUrl.isBlank() ? Mobile.lanAddresses().stream().findFirst().orElse("") : "127.0.0.1";
                    if (requestedAddress.isBlank()) throw new RequestFail(503, "Connection unavailable on this network.");
                }
                InetAddress bind = ShareTransport.lanAddress(requestedAddress);
                if (!bind.isLoopbackAddress() && NetworkInterface.getByInetAddress(bind) == null)
                    throw new RequestFail(400, "Select an interface on this computer.");
                long port = body.longVal("port");
                if (port < 0 || port > 65535) throw new RequestFail(400, "Invalid Share port.");
                ShareSession session = new ShareSession(projects.projectDir(body.str("project", "")), body.str("name", ""), body.str("displayName", ""));
                if (useBluetooth) session.guestLimit(body.str("group", "direct").equals("group") ? 3 : 1);
                try { transport = new ShareTransport(session, bind, (int) port); }
                catch (Exception e) { session.close(); throw e; }
                if (useBluetooth) {
                    try { bluetooth = ShareBluetooth.start("host", Integer.toString(transport.port())); }
                    catch (Exception e) { transport.close(); transport = null; throw e; }
                }
                session.avatar(settings.shareBird);
                relayError = ""; relay = null;
                if (!relayUrl.isBlank()) {
                    String relayHostKey = ShareSession.token();
                    initializationThread = Thread.currentThread(); relayStarted = System.currentTimeMillis(); relayStartupDuration = 0; relayLatency = -1; relayState = "CHECKING"; relayAttempts = 0;
                    try {
                        relayCrypto = new ShareCrypto();
                        relay = new ShareRelay(relayUrl, session.id(), relayHostKey, session.invitation(), stage -> relayState = stage);
                        relayState = "CONNECTED"; relayLastConnected = System.currentTimeMillis(); relayStartupDuration = relayLastConnected - relayStarted; relayLatency = relay.readinessLatency();
                    } catch (Exception e) {
                        relay = null; transport.close(); transport = null; hosting = null; projectId = null;
                        relayState = "FAILED"; relayError = e instanceof InterruptedException ? "Relay connection cancelled." : "Unable to reach the Lark Share relay. Check your internet connection or retry.";
                        throw new RequestFail(503, relayError);
                    } finally { initializationThread = null; Thread.interrupted(); }
                }
                hosting = session; bindAddress = bind; projectId = body.str("project", ""); connection = "Connected";
                if (relay != null) {
                    ShareRelay activeRelay = relay;
                    relayWorker = ShareTransport.daemon("lark-share-relay-host").newThread(() -> relayLoop(activeRelay, session)); relayWorker.start();
                }
                if (!useBluetooth && relayUrl.isBlank() && (!body.has("discovery") || body.bool("discovery"))) discoverable(true);
                if (discovery != null) {
                    codes = new ShareCode(transport.fingerprint, System::currentTimeMillis);
                    transport.codes = codes;
                    codes.create(ShareCode.DEFAULT_TTL);
                }
                session.onClose = () -> { if (discovery != null) discovery.close(); };
                hostInvitation = new Json.Obj().put("version", ShareSession.VERSION).put("address", bind.getHostAddress())
                        .put("port", transport.port()).put("fingerprint", transport.fingerprint)
                        .put("session", session.id()).put("invitation", session.invitation());
                if (useBluetooth) hostInvitation.put("bluetooth", bluetooth.ready[1]).put("channel", Integer.parseInt(bluetooth.ready[2]));
                if (relay != null) hostInvitation.put("relay", relayUrl).put("relayPublicKey", relayCrypto.publicKey()).put("fingerprint", relayCrypto.fingerprint());
                // An invitation is sensitive and is returned ONLY for an explicit local host action.
                return status().put("invitation", Base64.getUrlEncoder().withoutPadding().encodeToString(hostInvitation.write().getBytes(StandardCharsets.UTF_8)))
                        .put("fingerprint", hostInvitation.str("fingerprint")).put("address", bind.getHostAddress()).put("bluetooth", useBluetooth);
            }
            case "invitation" -> {
                if (hosting == null) throw new RequestFail(403, "Only the host can issue invitations.");
                hosting.localStatus();
                return ShareSession.ok().put("invitation", Base64.getUrlEncoder().withoutPadding()
                        .encodeToString(hostInvitation.write().getBytes(StandardCharsets.UTF_8))).put("fingerprint", hostInvitation.str("fingerprint")).put("address", bindAddress.getHostAddress()).put("relay", relay != null).put("bluetooth", bluetooth != null);
            }
            case "request" -> {
                // Request Access from a Nearby card. No invitation secret: the host sees a pending request and decides.
                if (hosting != null || target != null) throw new RequestFail(409, "End or leave your current Share session first.");
                boolean bluetoothRequest = body.bool("bluetooth");
                String address = body.str("address", ""); long port = body.longVal("port");
                if (bluetoothRequest) {
                    if (!address.matches("[a-fA-F0-9]{12}")) throw new RequestFail(400, "Invalid Bluetooth device address.");
                    bluetooth = ShareBluetooth.start("guest", address, "0");
                    address = "127.0.0.1"; port = Integer.parseInt(bluetooth.ready[1]);
                }
                ShareTransport.lanAddress(address);
                if (port < 1 || port > 65535) throw new RequestFail(400, "Invalid Share port.");
                String[] seen = new String[1];
                Json.Obj reply;
                try {
                    reply = ShareTransport.exchange(address, (int) port, null, new Json.Obj().put("version", ShareSession.VERSION).put("action", "request")
                            .put("name", ShareSession.label(body.str("displayName", ""))).put("bird", ShareSession.bird(settings.shareBird))
                            .put("client", client).put("device", deviceName()), seen);
                } catch (RequestFail e) { if (bluetoothRequest && bluetooth != null) { bluetooth.close(); bluetooth = null; } throw e; }
                catch (Exception e) { if (bluetoothRequest && bluetooth != null) { bluetooth.close(); bluetooth = null; } throw new RequestFail(503, bluetoothRequest ? "Couldn't reach that Bluetooth host. Check pairing and try again." : "Couldn't reach that host. It may have stopped sharing, or your network blocks computers from connecting to each other (common on school and guest Wi-Fi)."); }
                if (!reply.bool("ok")) { if (bluetoothRequest && bluetooth != null) { bluetooth.close(); bluetooth = null; } throw new RequestFail((int) reply.longVal("code"), reply.str("error", "The host refused the request.")); }
                if (seen[0] == null || !reply.str("session", "").matches("[a-f0-9]{64}")) { if (bluetoothRequest && bluetooth != null) { bluetooth.close(); bluetooth = null; } throw new RequestFail(502, "That host gave an invalid answer."); }
                // Trust on first use: from now on every request is pinned to this certificate. Both screens show
                // the same verification snippet so the host can confirm it's really this guest's connection.
                target = new Json.Obj().put("version", ShareSession.VERSION).put("address", address).put("port", port)
                        .put("fingerprint", seen[0]).put("session", reply.str("session"));
                device = reply.str("device"); credential = reply.str("credential");
                connection = "Waiting for Approval";
                return status();
            }
            case "code" -> {
                if (hosting == null) throw new RequestFail(403, "Only the host can create a Lark code.");
                if (discovery == null) throw new RequestFail(409, "Turn on LAN discovery to use a short Lark code. The long private invitation works without it.");
                long minutes = body.has("minutes") ? body.longVal("minutes") : 15;
                if (minutes < 1 || minutes > 60) throw new RequestFail(400, "A Lark code can last 1 to 60 minutes.");
                if (codes == null) { codes = new ShareCode(transport.fingerprint, System::currentTimeMillis); transport.codes = codes; }
                codes.create(minutes * 60_000L);
                return status();
            }
            case "code-revoke" -> {
                if (hosting == null) throw new RequestFail(403, "Only the host can revoke a Lark code.");
                if (codes != null) codes.revoke();
                return status();
            }
            case "join" -> {
                if (hosting != null || target != null) throw new RequestFail(409, "End or leave your current Share session first.");
                String shortCode = ShareCode.normalize(body.str("invitation", ""));
                if (shortCode == null && looksLikeShortCode(body.str("invitation", "")))
                    throw new RequestFail(400, "Enter a six-character share code, such as 7K9M2P. Codes never contain 0, O, 1, I or L.");
                if (shortCode == null && !body.bool("verified")) throw new RequestFail(400, "Verify the invitation with the host over a trusted channel first.");
                String invitation = body.str("invitation", "");
                if (invitation.length() > 8192) throw new RequestFail(400, "Invalid invitation: that's too long to be a Lark invitation. Copy just the invitation text.");
                Json.Obj parsed = shortCode != null ? resolveCode(shortCode, nearbyAll()) : decodeInvitation(invitation);
                if (parsed.longVal("version") != ShareSession.VERSION) throw new RequestFail(409, "Incompatible Lark Share protocol.");
                if (!parsed.str("session", "").matches("[a-f0-9]{64}") || !parsed.str("invitation", "").matches("[a-f0-9]{64}"))
                    throw new RequestFail(400, "Invalid invitation credentials.");
                if (!parsed.str("bluetooth", "").isBlank()) {
                    String address = parsed.str("bluetooth", ""); long channel = parsed.longVal("channel");
                    if (!address.matches("[a-fA-F0-9]{12}") || channel < 1 || channel > 30) throw new RequestFail(400, "Invalid Bluetooth invitation.");
                    bluetooth = ShareBluetooth.start("guest", address, Long.toString(channel));
                    parsed.put("address", "127.0.0.1").put("port", Integer.parseInt(bluetooth.ready[1]));
                }
                if (!parsed.str("relay", "").isBlank()) {
                    String invitedRelay = ShareRelay.validate(parsed.str("relay"));
                    boolean official = invitedRelay.equals(ShareRelay.validate(Settings.DEFAULT_SHARE_RELAY));
                    boolean configured = settings.shareRelayUrl != null && !settings.shareRelayUrl.isBlank() && invitedRelay.equals(ShareRelay.validate(settings.shareRelayUrl));
                    if (!official && !configured)
                        throw new RequestFail(400, "This invitation uses a different relay. Verify the service with the host before changing your Share connection.");
                    initializationThread = Thread.currentThread(); relayStarted = System.currentTimeMillis(); relayStartupDuration = 0; relayLatency = -1; relayState = "CHECKING";
                    try { relayLatency = ShareRelay.waitReady(parsed.str("relay"), stage -> relayState = stage); relayState = "AUTHENTICATING"; }
                    catch (Exception e) { relayState = "FAILED"; relayError = e instanceof InterruptedException ? "Relay connection cancelled." : "Unable to reach the Lark Share relay. Check your internet connection or retry."; throw new RequestFail(503, relayError); }
                    finally { initializationThread = null; Thread.interrupted(); }
                }
                Json.Obj result;
                if (!parsed.str("relay", "").isBlank()) initializationThread = Thread.currentThread();
                try { result = send(parsed, request(parsed, "join").put("invitation", parsed.str("invitation")).put("client", client).put("device", deviceName())
                        .put("name", ShareSession.label(body.str("displayName", ""))).put("bird", ShareSession.bird(settings.shareBird))); }
                catch (RequestFail e) { if (bluetooth != null) { bluetooth.close(); bluetooth = null; } throw e; }
                catch (Exception e) {
                    if (bluetooth != null) { bluetooth.close(); bluetooth = null; throw new RequestFail(503, "Could not connect over Bluetooth. Pair the computers in Windows and try again."); }
                    if (e instanceof InterruptedException) { relayState = "FAILED"; throw new RequestFail(503, "Relay connection cancelled."); }
                    if (!parsed.str("relay", "").isBlank()) { relayState = "FAILED"; relayError = "Couldn't reach the Share relay. Check that its HTTPS address is available and approved by your network, then retry."; throw new RequestFail(503, relayError); }
                    if (ShareTransport.lanAddress(parsed.str("address", "")).isLoopbackAddress())
                        throw new RequestFail(503, "This invitation points at 127.0.0.1 (\"this computer only\"), so it can't work from another computer. On the host, end the session and host again on its Wi-Fi or Ethernet address, then send the new invitation.");
                    throw new RequestFail(503, "Couldn't reach the host at " + parsed.str("address", "?") + ":" + parsed.longVal("port")
                            + ". Make sure you're on the same network, or have the host pick a different address (its Ethernet or Wi-Fi adapter) and send a new invitation. If it still fails, set the host's network to Private in Windows and allow Lark through the firewall.");
                } finally { initializationThread = null; Thread.interrupted(); }
                device = result.str("device"); credential = result.str("credential");
                target = parsed;
                if (!parsed.str("relay", "").isBlank()) { relayState = "CONNECTED"; relayLastConnected = System.currentTimeMillis(); relayStartupDuration = relayLastConnected - relayStarted; relayError = ""; }
                connection = "Waiting for Approval";
                return status();
            }
            case "avatar" -> {
                String bird = ShareSession.bird(body.str("bird", "classic"));
                settings.shareBird = bird; settings.save();
                if (hosting != null) hosting.avatar(bird);
                else if (target != null) avatarDirty = true;
                return ShareSession.ok();
            }
            case "decide" -> {
                if (hosting == null) throw new RequestFail(403, "Only the host can approve or revoke devices.");
                hosting.decide(body.str("device", ""), body.bool("approve"), body.str("role", "editor"));
                return status();
            }
            case "open", "sync", "presence" -> {
                if (hosting != null) return hosting.hostCommand(body);
                if (target == null) throw new RequestFail(409, "Join a Share session first.");
                Json.Obj request = request(target, action).put("device", device).put("credential", credential)
                        .put("path", body.str("path", "")).put("writer", body.str("writer", "")).put("since", body.longVal("since"))
                        .put("anchor", body.str("anchor", "")).put("head", body.str("head", ""));
                if (body.obj("operation") != null) request.put("operation", body.obj("operation"));
                if (body.obj("operation") != null && body.arr("operations") != null) request.put("operations", body.arr("operations"));
                return send(target, request);
            }
            case "review" -> {
                if (hosting == null) throw new RequestFail(403, "Only the host can review shared changes.");
                Json.Obj review = hosting.review(); reviewed = review.write();
                return review;
            }
            case "acknowledge" -> {
                if (hosting == null || reviewed == null || !reviewed.equals(hosting.review().write())) throw new RequestFail(409, "Source changed. Review again before running.");
                hosting.acknowledgeRun(); reviewed = null; return status();
            }
            case "security" -> {
                if (hosting == null) throw new RequestFail(403, "Only the host can change security settings.");
                if (relay != null && body.bool("discovery")) throw new RequestFail(409, "LAN discovery and short codes are unavailable in HTTPS relay mode. Share the private invitation instead.");
                hosting.settings(body.str("role", "editor"), body.longVal("minutes"));
                if (body.has("discovery")) discoverable(body.bool("discovery")); return status();
            }
            case "files" -> {
                if (hosting != null) return hosting.hostCommand(body);
                if (target == null) throw new RequestFail(409, "Join a Share session first.");
                return peer(action);
            }
            case "source" -> {
                if (target == null) throw new RequestFail(409, "Join a Share session first.");
                return sendPeer("read", body.str("path", ""));
            }
            case "end" -> { if (hosting == null) throw new RequestFail(403, "Only the host can end this session."); close(); return status(); }
            case "leave" -> {
                if (target != null) { try { peer("leave"); } catch (Exception ignored) { } }
                close(); return status();
            }
            case "bluetooth-test" -> {
                if (bluetooth == null || target == null) throw new RequestFail(409, "Join a Bluetooth session to test its connection.");
                long started = System.nanoTime();
                Json.Obj sample = peer("connection-test");
                long elapsed = Math.max(1, System.nanoTime() - started);
                int bytes = sample.str("sample", "").getBytes(StandardCharsets.UTF_8).length;
                if (bytes != 16384) throw new RequestFail(502, "The host returned an invalid test sample.");
                return ShareSession.ok().put("bytes", bytes).put("elapsedMs", Math.max(1, elapsed / 1_000_000))
                        .put("bytesPerSecond", (long) (bytes * 1_000_000_000.0 / elapsed));
            }
            case "status" -> { return status(); }
            default -> throw new RequestFail(400, "Unknown Share control.");
        }
    }
    /**
     * Pasted invitations arrive mangled by chat apps and mail: wrapped lines, zero-width characters,
     * smart quotes, code fences, standard (+/=) Base64, percent-encoding or a "Lark invitation:" label.
     * Only the characters of the encoded invitation are kept; nothing about its contents is trusted
     * more than before (credentials are still format-checked and the TLS fingerprint still pinned).
     */
    static String normalizeInvitation(String raw) {
        if (raw == null) return "";
        String text = raw;
        if (text.contains("%")) {
            try { text = java.net.URLDecoder.decode(text.replace("+", "%2B"), StandardCharsets.UTF_8); } catch (IllegalArgumentException ignored) { }
        }
        text = text.replaceAll("[\\u200B-\\u200F\\u2028-\\u202F\\u2060-\\u206F\\uFEFF\\u00AD]", "").replaceAll("\\s+", "");
        StringBuilder best = new StringBuilder(), run = new StringBuilder();
        for (int i = 0; i <= text.length(); i++) {
            char c = i < text.length() ? text.charAt(i) : ' ';
            boolean b64 = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' || c == '_' || c == '+' || c == '/';
            if (b64) run.append(c);
            else { if (run.length() > best.length()) best = run; run = new StringBuilder(); }
        }
        return best.toString().replace('+', '-').replace('/', '_');
    }
    static Json.Obj decodeInvitation(String raw) {
        String clean = normalizeInvitation(raw);
        if (clean.length() < 40 || clean.length() > 2048) throw new RequestFail(400, "Invalid invitation: it looks incomplete. Ask the host to copy the whole invitation again.");
        try { return ShareTransport.parse(Base64.getUrlDecoder().decode(clean)); }
        catch (RuntimeException | java.io.IOException e) {
            throw new RequestFail(400, "Invalid invitation: part of it is missing or changed. Ask the host to press Copy invitation and send it again.");
        }
    }
    private static String deviceName() {
        String name = System.getenv("COMPUTERNAME");
        if (name == null || name.isBlank()) name = System.getenv("HOSTNAME"); // bash doesn't export this, so usually unset
        if (name == null || name.isBlank()) {
            // macOS and Linux: the computer's network name, e.g. "Treys-MacBook-Air.local" -> "Treys-MacBook-Air".
            try { name = java.net.InetAddress.getLocalHost().getHostName().replaceFirst("\\.(local|lan|home)$", ""); } catch (Exception e) { name = null; }
            if (name != null && (name.isBlank() || name.matches("[0-9.:]+") || name.equalsIgnoreCase("localhost"))) name = null;
        }
        if (name == null || name.isBlank()) name = System.getProperty("os.name", "Computer");
        return ShareSession.label(name);
    }
    /**
     * One card per session id. Sessions that stop answering show as "unavailable" for 30 s, then disappear.
     * Status reflects this computer's own request: pending / connected / denied.
     */
    synchronized Json.Arr nearbyCards(List<Json.Obj> found, long now) {
        for (Json.Obj item : found) {
            String id = item.str("id", "");
            if (!id.matches("[a-f0-9]{12}")) id = item.str("instance", "");
            if (id.isEmpty()) continue;
            item.put("id", id).put("bird", ShareSession.bird(item.str("bird", "classic")));
            nearbySeen.put(id, new Object[]{item, now});
        }
        nearbySeen.values().removeIf(v -> now - (long) v[1] > 30_000);
        Json.Arr out = new Json.Arr();
        for (var entry : nearbySeen.entrySet()) {
            Json.Obj card = (Json.Obj) entry.getValue()[0];
            String id = entry.getKey(), state = now - (long) entry.getValue()[1] > 0 ? "unavailable" : card.str("status", "available");
            if (!state.equals("full") && !state.equals("unavailable")) state = "available";
            // Denied wins: after a denial the guest still holds the old target until it leaves.
            if (deniedSessions.contains(id)) state = "denied";
            else if (target != null && target.str("session", "").startsWith(id)) state = connection.equals("Connected") ? "connected" : "pending";
            out.add(new Json.Obj().put("id", id).put("name", card.str("name", "Lark")).put("host", card.str("host", "Host")).put("bird", card.str("bird", "classic"))
                    .put("address", card.str("address", "")).put("port", card.longVal("port")).put("count", card.str("count", "")).put("status", state));
        }
        return out;
    }
    static boolean looksLikeShortCode(String raw) {
        String s = raw == null ? "" : raw.replaceAll("[^A-Za-z0-9]", "");
        return s.length() <= 16 && (s.length() <= 9 || s.toUpperCase(java.util.Locale.ROOT).startsWith("LARK"));
    }
    private static List<Json.Obj> nearbyAll() {
        List<String> all = Mobile.lanAddresses().stream().limit(6).toList();
        if (all.isEmpty()) throw new RequestFail(400, "No LAN interface is available. Use a private invitation.");
        List<java.util.concurrent.CompletableFuture<Json.Arr>> scans = all.stream().map(ip -> java.util.concurrent.CompletableFuture.supplyAsync(() -> {
            try { return ShareDiscovery.nearby(ShareTransport.lanAddress(ip)); } catch (Exception e) { return new Json.Arr(); }
        })).toList();
        java.util.Map<String, Json.Obj> found = new java.util.LinkedHashMap<>();
        for (var scan : scans) for (Json.Value item : scan.join().values()) if (item instanceof Json.Obj obj) found.putIfAbsent(obj.str("instance", ""), obj);
        return new java.util.ArrayList<>(found.values());
    }
    /**
     * Finds which nearby host holds this code. Discovery data is untrusted: a host only counts once it returns
     * a MAC keyed by the code over the certificate fingerprint we actually saw, and we then pin that fingerprint.
     */
    static Json.Obj resolveCode(String code, List<Json.Obj> candidates) {
        List<Json.Obj> list = candidates.stream().filter(c -> c.longVal("port") > 0 && c.longVal("port") < 65536).limit(32).toList();
        List<java.util.concurrent.CompletableFuture<Object>> tries = list.stream().map(c -> java.util.concurrent.CompletableFuture.supplyAsync(() -> {
            try { return tryCode(code, c.str("address", ""), (int) c.longVal("port")); }
            catch (RequestFail e) { return e; }
            catch (Exception e) { return null; }
        })).toList();
        RequestFail best = null; boolean stale = false;
        for (var t : tries) {
            Object r = t.join();
            if (r instanceof Json.Obj found) return found;
            // A 410 at hello only means that host's own code is expired or revoked, not that it was this code,
            // so it must not hide the real answer (e.g. another Lark host in the same classroom).
            if (r instanceof RequestFail e && e.status == 410) stale = true;
            else if (r instanceof RequestFail e && e.status != 404 && best == null) best = e;
        }
        if (best != null) throw best;
        throw new RequestFail(404, "No Lark session with that code was found on this network. Check the code, and that both computers are on the same Wi-Fi or wired network. "
                + (stale ? "If the code is older than its time limit or the host revoked it, ask for a new one. " : "")
                + "School and guest networks often block computers from finding each other; the long private invitation still works anywhere the host can be reached.");
    }
    private static Json.Obj tryCode(String code, String address, int port) throws Exception {
        String guestNonce = ShareSession.token();
        String[] seen = new String[1];
        Json.Obj hello = ShareTransport.exchange(address, port, null, new Json.Obj().put("version", ShareSession.VERSION).put("action", "code-hello").put("nonce", guestNonce), seen);
        if (!hello.bool("ok")) throw new RequestFail((int) hello.longVal("code"), hello.str("error", "Lark code refused."));
        if (seen[0] == null || !hello.str("nonce", "").matches("[a-f0-9]{64}")) return null;
        byte[] key = ShareCode.key(code, seen[0]);
        // Wrong code or a spoofed responder: its MAC can't match, so we never send our proof to it.
        if (!ShareSession.equal(ShareCode.mac(key, "host", seen[0], guestNonce, hello.str("nonce")), hello.str("proof", ""))) return null;
        Json.Obj claim = ShareTransport.exchange(address, port, seen[0], new Json.Obj().put("version", ShareSession.VERSION).put("action", "code-claim")
                .put("nonce", hello.str("nonce")).put("proof", ShareCode.mac(key, "guest", seen[0], guestNonce, hello.str("nonce"))));
        if (!claim.bool("ok")) throw new RequestFail((int) claim.longVal("code"), claim.str("error", "Lark code refused."));
        if (!claim.str("session", "").matches("[a-f0-9]{64}") || !claim.str("invitation", "").matches("[a-f0-9]{64}")) return null;
        return new Json.Obj().put("version", ShareSession.VERSION).put("address", address).put("port", port).put("fingerprint", seen[0])
                .put("session", claim.str("session")).put("invitation", claim.str("invitation"));
    }
    private Json.Obj peer(String action) throws Exception { return sendPeer(action, ""); }
    private Json.Obj sendPeer(String action, String path) throws Exception {
        try {
            Json.Obj result = send(target, request(target, action).put("device", device).put("credential", credential).put("path", path));
            connection = "Connected";
            if (!target.str("relay", "").isBlank()) { relayState = "CONNECTED"; relayLastConnected = System.currentTimeMillis(); relayError = ""; }
            return result;
        } catch (RequestFail e) {
            connection = "Connection Lost";
            throw e;
        } catch (Exception e) { connection = "Reconnecting"; if (!target.str("relay", "").isBlank()) { relayState = "RECONNECTING"; relayError = "Relay connection lost. Retrying when the connection returns."; } throw e; }
    }
    private static Json.Obj request(Json.Obj target, String action) {
        return new Json.Obj().put("version", ShareSession.VERSION).put("session", target.str("session")).put("action", action);
    }
    private Json.Obj send(Json.Obj target, Json.Obj request) throws Exception {
        String relay = target.str("relay", "");
        if (!relay.isBlank()) {
            try { return ShareRelay.send(relay, target.str("session"), target.str("invitation"), target.str("relayPublicKey", ""), target.str("fingerprint", ""), request); }
            catch (java.io.IOException e) { if (this.target == target) { relayState = "RECONNECTING"; relayError = "Relay connection lost. Retrying when the connection returns."; } throw e; }
        }
        long port = target.longVal("port");
        if (port < 1 || port > 65535) throw new RequestFail(400, "Invalid invitation port.");
        Json.Obj reply = ShareTransport.exchange(target.str("address"), (int) port, target.str("fingerprint"), request);
        if (!reply.bool("ok")) throw new RequestFail((int) reply.longVal("code"), reply.str("error", "Share request denied."));
        if (reply.longVal("version") != ShareSession.VERSION) throw new RequestFail(409, "Incompatible Lark Share protocol response.");
        return reply;
    }
    private void relayLoop(ShareRelay active, ShareSession session) {
        int failures = 0;
        while (!Thread.currentThread().isInterrupted()) {
            try {
                Json.Obj result = active.poll();
                relayError = ""; relayState = "CONNECTED"; relayLastConnected = System.currentTimeMillis(); relayAttempts = 0; failures = 0;
                Json.Obj item = result.obj("item");
                if (item == null) continue;
                Json.Obj envelope = item.obj("request"), response;
                ShareCrypto.Incoming incoming;
                try { incoming = relayCrypto.open(session.id(), envelope); }
                catch (Exception invalid) { active.reply(item.str("id", ""), ShareTransport.error(400, "Invalid encrypted request.")); continue; }
                Json.Obj request = incoming.request();
                try {
                    if (request.str("action", "").equals("request")) response = session.request(request, "relay:" + request.str("client", "unknown"));
                    else response = session.command(request);
                } catch (RequestFail e) { response = ShareTransport.error(e.status, e.getMessage()); }
                  catch (Exception e) { response = ShareTransport.error(400, "Invalid Share message."); }
                active.reply(item.str("id", ""), ShareCrypto.seal(session.id(), incoming, response));
            } catch (InterruptedException e) { Thread.currentThread().interrupt(); break; }
            catch (Exception e) {
                if (hosting != session || Thread.currentThread().isInterrupted()) break;
                relayError = "Relay connection interrupted. Lark is trying to reconnect; unsent edits stay on this device.";
                relayState = "RECONNECTING"; relayAttempts = ++failures;
                if (failures > 8) { relayState = "FAILED"; relayError = "Unable to reconnect to the relay. Open Share and retry."; break; }
                try { Thread.sleep(Math.min(30_000L, 1000L << Math.min(failures - 1, 5)) + java.util.concurrent.ThreadLocalRandom.current().nextLong(500)); active.restore(); relayState = "CONNECTED"; relayLastConnected = System.currentTimeMillis(); relayError = ""; }
                catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); break; }
                catch (Exception ignored) { }
            }
        }
    }
    private Json.Obj status() throws Exception {
        recordRelayState();
        if (hosting != null && hosting.expired()) close();
        Json.Obj result = ShareSession.ok().put("bird", ShareSession.bird(settings.shareBird)).put("connection", connection).put("hosting", hosting != null)
                .put("joined", target != null).put("mode", "collaborative").put("project", projectId).put("sessionId", hosting != null ? hosting.id() : target != null ? target.str("session") : "").put("identity", hosting != null ? "host" : device);
        result.put("relayUrl", settings.shareRelayUrl == null ? "" : settings.shareRelayUrl).put("defaultRelayUrl", Settings.DEFAULT_SHARE_RELAY);
        result.put("relayState", relayState).put("relayError", relayError).put("relayAttempts", relayAttempts).put("relayLastConnected", relayLastConnected);
        if (hosting != null && relay != null && !"CONNECTED".equals(relayState)) result.put("connection", relayState.equals("FAILED") ? "Connection Lost" : "Reconnecting").put("error", relayError);
        if (hosting != null && codes != null) { Json.Obj c = codes.status(); result.put("code", c.str("code", "")).put("codeState", c.str("codeState", "none")).put("codeExpiresIn", c.longVal("codeExpiresIn")); }
        if (hosting != null) result.put("verification", ShareTransport.verification(hostInvitation != null ? hostInvitation.str("fingerprint") : transport.fingerprint));
        if (target != null) result.put("verification", ShareTransport.verification(target.str("fingerprint", "")));
        if (hosting != null) result.put("discovery", discovery != null).put("discoveryError", discoveryError).put("session", hosting.localStatus()).put("port", transport.port()).put("fingerprint", transport.fingerprint)
                .put("relay", relay != null).put("relayError", relayError);
        if (target != null) {
            try {
                if (avatarDirty) {
                    try {
                        send(target, request(target, "avatar").put("device", device).put("credential", credential).put("bird", ShareSession.bird(settings.shareBird)));
                    } catch (RequestFail e) {
                        // Protocol-v2 hosts predating birds reject this optional operation.
                        // Continue polling them; authentication failures still propagate.
                        if (e.status != 403 || !"Share does not allow that operation.".equals(e.getMessage())) throw e;
                    }
                    avatarDirty = false;
                }
                long pollStarted = System.nanoTime();
                Json.Obj remote = peer("poll");
                if (bluetooth != null) result.put("bluetoothResponseMs", (System.nanoTime() - pollStarted) / 1_000_000);
                connection = remote.str("status", "pending").equals("approved") ? "Connected" : "Waiting for Approval";
                result.put("session", remote);
            } catch (Exception e) {
                // Keep the pinned target and credential for a subsequent retry; never auto-join anew.
                connection = e instanceof RequestFail ? "Connection Lost" : "Reconnecting";
                if (e instanceof RequestFail f && f.getMessage().contains("denied") && target.str("session", "").length() >= 12) deniedSessions.add(target.str("session").substring(0, 12));
                result.put("error", e instanceof RequestFail ? e.getMessage() : target.str("relay", "").isBlank()
                        ? "Cannot reach the pinned host. Make sure both computers are on the same network (wired or Wi-Fi), the host picked the right adapter, and the firewall allows Lark; then retry or leave."
                        : "Cannot reach the Share relay. Check its HTTPS address and whether your network allows it; your pending edits remain on this device.");
            }
            result.put("connection", connection);
        }
        if (bluetooth != null) result.put("bluetoothActive", true).put("bluetoothSentBytesPerSecond", bluetooth.sentRate()).put("bluetoothReceivedBytesPerSecond", bluetooth.receivedRate());
        return result;
    }
    private Json.Obj relayProgress() {
        recordRelayState();
        Json.Arr log = new Json.Arr();
        synchronized (relayLog) { relayLog.forEach(log::add); }
        return ShareSession.ok().put("state", relayState).put("started", relayStarted).put("lastConnected", relayLastConnected)
                .put("startupDuration", relayStartupDuration).put("latency", relayLatency).put("attempts", relayAttempts).put("error", relayError).put("log", log);
    }
    private void recordRelayState() {
        synchronized (relayLog) {
            if (relayState.equals(loggedRelayState)) return;
            loggedRelayState = relayState;
            if (relayLog.size() >= 32) relayLog.removeFirst();
            relayLog.addLast(java.time.Instant.now() + " " + relayState);
        }
    }
    private void discoverable(boolean enabled) {
        if (discovery != null) { discovery.close(); discovery = null; }
        if (!enabled && codes != null) codes.revoke(); // codes are resolved only via discovery
        discoveryError = "";
        if (enabled) {
            try { discovery = new ShareDiscovery(bindAddress, transport.port(), hosting.id(), hosting::discoveryInfo); }
            catch (Exception e) { discoveryError = "LAN discovery unavailable on this interface. Use the private invitation; check multicast/firewall settings."; }
        }
    }
    synchronized void guardWrite(String id, String path) {
        if (hosting != null && id.equals(projectId) && (path == null || hosting.shares(path)))
            throw new RequestFail(409, "This project is shared. Use synchronized documents; file structure changes are locked until Share ends.");
    }
    /** True while this Lark is a guest in someone else's Share session. */
    synchronized boolean joined() { return target != null && hosting == null; }
    synchronized Json.Obj inviteForFriend() throws Exception {
        if (hosting == null || hostInvitation == null) throw new RequestFail(409, "Start a Lark Share host session first before inviting a friend.");
        Json.Obj local = hosting.localStatus();
        String inv = Base64.getUrlEncoder().withoutPadding()
                .encodeToString(hostInvitation.write().getBytes(StandardCharsets.UTF_8));
        return new Json.Obj()
                .put("sessionId", hosting.id())
                .put("sessionName", local.str("name", "Lark Share"))
                .put("invitation", inv);
    }
    synchronized void guardRun(String id) {
        if (hosting != null && id.equals(projectId)) hosting.saveForRun();
        if (hosting != null && id.equals(projectId) && hosting.needsReview())
            throw new RequestFail(409, "Collaborators changed this project. Open Share → Review Changes before running, debugging, testing or opening a terminal.");
    }
    @Override public synchronized void close() {
        if (bluetooth != null) bluetooth.close(); bluetooth = null;
        if (relayWorker != null) relayWorker.interrupt(); relayWorker = null;
        if (relay != null) relay.close(); relay = null; relayCrypto = null;
        if (discovery != null) discovery.close(); discovery = null;
        if (transport != null) transport.close();
        else if (hosting != null) hosting.close();
        transport = null; hosting = null; codes = null; target = null; hostInvitation = null; device = null; credential = null;
        connection = "Disconnected"; projectId = null; reviewed = null; avatarDirty = false; relayError = ""; relayState = "DISCONNECTED";
    }
}
