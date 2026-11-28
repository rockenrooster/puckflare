package dev.puckflare.game;

import android.content.Context;
import android.net.wifi.WifiManager;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Random;

/**
 * Finds one other Puckflare app on the same Wi-Fi and links the two with a TCP socket.
 * Every searching device listens on GAME_PORT and broadcasts a beacon with a random id; a device that hears a
 * lower id connects to it. The device that accepts is the host (role 0), the one that connects is role 1.
 * Messages are single lines of JSON. Events to JS: paired {role}, msg {data}, gone.
 */
@CapacitorPlugin(name = "Lan")
public class LanPlugin extends Plugin {
    private static final int BEACON_PORT = 47801, GAME_PORT = 47802;
    private static final String TAG = "PUCKFLARE1 ";

    private volatile boolean searching;
    private volatile Socket sock;
    private volatile OutputStream out;
    private ServerSocket server;
    private DatagramSocket udp;
    private WifiManager.MulticastLock lock;
    private long id;

    @PluginMethod
    public void start(PluginCall call) {
        stopAll();
        id = new Random().nextLong() & Long.MAX_VALUE;
        searching = true;
        try {
            WifiManager wifi = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            lock = wifi.createMulticastLock("puckflare");
            lock.setReferenceCounted(false);
            lock.acquire();
        } catch (Exception e) { /* no Wi-Fi manager: broadcasts may still get through */ }
        new Thread(this::acceptLoop, "lan-accept").start();
        new Thread(this::beaconLoop, "lan-beacon").start();
        call.resolve();
    }

    @PluginMethod
    public void send(PluginCall call) {
        OutputStream o = out;
        String data = call.getString("data", "");
        if (o != null) {
            try {
                o.write((data + "\n").getBytes(StandardCharsets.UTF_8));
                o.flush();
            } catch (Exception e) { drop(); }
        }
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopAll();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() { stopAll(); }

    private void acceptLoop() {
        try {
            ServerSocket s = new ServerSocket();
            s.setReuseAddress(true);
            s.bind(new InetSocketAddress(GAME_PORT));
            synchronized (this) { if (!searching) { s.close(); return; } server = s; }
            while (searching) linked(s.accept(), 0);
        } catch (Exception e) { /* closed by stopAll or linked */ }
    }

    private void beaconLoop() {
        try {
            DatagramSocket u = new DatagramSocket(null);
            u.setReuseAddress(true);
            u.setBroadcast(true);
            u.setSoTimeout(250);
            u.bind(new InetSocketAddress(BEACON_PORT));
            synchronized (this) { if (!searching) { u.close(); return; } udp = u; }
            byte[] beacon = (TAG + id).getBytes(StandardCharsets.UTF_8), buf = new byte[64];
            long nextSend = 0;
            while (searching) {
                if (System.currentTimeMillis() >= nextSend) {
                    for (InetAddress b : broadcasts()) {
                        try { u.send(new DatagramPacket(beacon, beacon.length, b, BEACON_PORT)); } catch (Exception e) { /* that network refused it */ }
                    }
                    nextSend = System.currentTimeMillis() + 500;
                }
                DatagramPacket p = new DatagramPacket(buf, buf.length);
                try { u.receive(p); } catch (java.net.SocketTimeoutException e) { continue; }
                String msg = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8);
                if (!msg.startsWith(TAG)) continue;
                long other;
                try { other = Long.parseLong(msg.substring(TAG.length()).trim()); } catch (NumberFormatException e) { continue; }
                if (other >= id) continue;                    // our own beacon, or a device that will call us
                try {
                    Socket s = new Socket();
                    s.connect(new InetSocketAddress(p.getAddress(), GAME_PORT), 2000);
                    linked(s, 1);
                } catch (Exception e) { /* try again on its next beacon */ }
            }
        } catch (Exception e) { /* closed by stopAll or linked */ }
    }

    private static List<InetAddress> broadcasts() {
        List<InetAddress> list = new ArrayList<>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InterfaceAddress a : ni.getInterfaceAddresses())
                    if (a.getAddress() instanceof Inet4Address && a.getBroadcast() != null) list.add(a.getBroadcast());
            }
            list.add(InetAddress.getByName("255.255.255.255"));
        } catch (Exception e) { /* keep whatever was found */ }
        return list;
    }

    private void linked(Socket s, int role) {
        synchronized (this) {
            if (!searching || sock != null) { closeQuiet(s); return; }
            searching = false;
            try {
                s.setTcpNoDelay(true);
                out = s.getOutputStream();
            } catch (Exception e) { closeQuiet(s); searching = true; return; }
            sock = s;
            closeSearch();
        }
        JSObject r = new JSObject();
        r.put("role", role);
        emit("paired", r);
        new Thread(() -> readLoop(s), "lan-read").start();
    }

    private void readLoop(Socket s) {
        try (BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = in.readLine()) != null) {
                JSObject m = new JSObject();
                m.put("data", line);
                emit("msg", m);
            }
        } catch (Exception e) { /* socket closed */ }
        if (sock == s) drop();
    }

    private void drop() {
        boolean was;
        synchronized (this) {
            was = sock != null;
            closeQuiet(sock);
            sock = null;
            out = null;
        }
        if (was) emit("gone", new JSObject());
    }

    private synchronized void closeSearch() {
        searching = false;
        closeQuiet(server); server = null;
        if (udp != null) { udp.close(); udp = null; }
        if (lock != null && lock.isHeld()) lock.release();
    }

    private synchronized void stopAll() {
        closeSearch();
        closeQuiet(sock);
        sock = null;
        out = null;
    }

    /** Plugin events go to the web view on the main thread. */
    private void emit(String name, JSObject data) { getBridge().executeOnMainThread(() -> notifyListeners(name, data)); }

    private static void closeQuiet(java.io.Closeable c) {
        try { if (c != null) c.close(); } catch (Exception e) { /* already closed */ }
    }
}
