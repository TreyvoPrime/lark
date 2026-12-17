package lark;

/** Regression checks for abandoned restart markers left by a crashed or old install. */
public final class InstanceRestartCheck {
    private static final long NOW = 1_800_000_000_000L;
    private static String marker(int port, String channel, long time) {
        return "port=" + port + "\nchannel=" + channel + "\nts=" + time + "\n";
    }
    private static void expect(Integer expected, String marker) {
        Integer actual = Instance.validRestartPort(marker, "desktop", NOW);
        if (!java.util.Objects.equals(expected, actual)) throw new AssertionError("Expected " + expected + ", got " + actual);
    }
    public static void main(String[] args) {
        expect(43123, marker(43123, "desktop", NOW - 1_000));
        expect(43123, marker(43123, "desktop", NOW - 90_000));
        expect(null, marker(43123, "desktop", NOW - 90_001));
        expect(null, marker(43123, "desktop", NOW - 86_400_000));
        expect(null, marker(43123, "portable", NOW));
        expect(null, marker(0, "desktop", NOW));
        expect(null, marker(65536, "desktop", NOW));
        expect(null, marker(43123, "desktop", NOW + 1));
        expect(null, "port=43123\n");
        expect(null, "port=oops\nchannel=desktop\nts=" + NOW);
        System.out.println("Instance restart marker regression checks passed (10 cases).");
    }
}
