import com.sun.jna.Library;
import com.sun.jna.Native;
import com.sun.jna.Pointer;
import java.nio.file.Files;
import java.nio.file.Path;

class JnaBench {
    interface Wisp extends Library {
        int wisp_abi_revision();
        Pointer wisp_create(String json, int seed);
        double wisp_artboard_width(Pointer p);
        String wisp_states_json(Pointer p);
        String wisp_drain_events_json(Pointer p);
        void wisp_destroy(Pointer p);
    }

    public static void main(String[] args) throws Exception {
        Wisp lib = Native.load(args[0], Wisp.class);
        Pointer p = lib.wisp_create(Files.readString(Path.of("examples/baby/baby.wisp.json")), 1);
        if (p == null) throw new IllegalStateException("invalid document");
        try {
            final int n = 20000;
            for (int pass = 0; pass < 4; pass++) {
                long a = System.nanoTime();
                int version = 0;
                for (int i = 0; i < n; i++) version += lib.wisp_abi_revision();
                long b = System.nanoTime();
                double width = 0;
                for (int i = 0; i < n; i++) width += lib.wisp_artboard_width(p);
                long c = System.nanoTime();
                int chars = 0;
                for (int i = 0; i < n; i++) chars += lib.wisp_states_json(p).length();
                long d = System.nanoTime();
                for (int i = 0; i < n; i++) chars += lib.wisp_drain_events_json(p).length();
                long e = System.nanoTime();
                if (version <= 0 || width <= 0 || chars == 0) throw new AssertionError();
                if (pass > 0) System.out.printf("{\"pass\":%d,\"zeroNs\":%.2f,\"pointerNs\":%.2f,\"statesStringNs\":%.2f,\"eventsStringNs\":%.2f}%n",
                    pass, (double)(b-a)/n,(double)(c-b)/n,(double)(d-c)/n,(double)(e-d)/n);
            }
        } finally { lib.wisp_destroy(p); }
    }
}
