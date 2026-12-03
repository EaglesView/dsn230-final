"""
Touch sensor over USB serial (Adafruit board), for the eye's Flinch / Sulk.

The board prints one line per change: "1" when touched, "0" when released
(also accepted: T1/T0, touch 1/0, down/up). See firmware/touch_sensor/.
This reads it in a thread, reconnects if the cable is pulled, and exposes
`down` (with a short latch so a tap between two WebSocket messages is never
lost). The server adds it to every message as "touch".

Port: "auto" picks the first Adafruit board (USB vendor 0x239A, or a port
described as Adafruit / CircuitPython); or give COM3, /dev/ttyACM0, ...
Needs pyserial; without it, touch is simply disabled.
"""
import threading
import time

try:
    import serial
    from serial.tools import list_ports
except ImportError:  # pyserial not installed
    serial = None

ADAFRUIT_VID = 0x239A
LATCH_S = 0.12  # a touch stays "down" at least this long (messages go out every ~33 ms)

ON = {"1", "t1", "touch 1", "down", "on"}
OFF = {"0", "t0", "touch 0", "up", "off"}


def find_port():
    if serial is None:
        return None
    for p in list_ports.comports():
        desc = f"{p.description} {p.manufacturer or ''} {p.product or ''}".lower()
        if p.vid == ADAFRUIT_VID or "adafruit" in desc or "circuitpython" in desc:
            return p.device
    return None


class TouchSerial:
    def __init__(self, port="auto", baud=115200):
        self.port_arg = port
        self.baud = baud
        self.port = None
        self.connected = False
        self._down = False
        self._down_until = 0.0
        self.running = True
        self.error = None if serial else "pyserial not installed (pip install pyserial)"

    @property
    def down(self):
        return self._down or time.time() < self._down_until

    def start(self):
        if serial is None:
            print(f"[touch] disabled: {self.error}")
            return
        threading.Thread(target=self.run, daemon=True).start()

    def run(self):
        warned = False
        while self.running:
            port = find_port() if self.port_arg == "auto" else self.port_arg
            if not port:
                if not warned:
                    print("[touch] no Adafruit board found; retrying every 2 s (--touch-port to pick one)")
                    warned = True
                time.sleep(2)
                continue
            try:
                with serial.Serial(port, self.baud, timeout=1) as ser:
                    self.port, self.connected, warned = port, True, False
                    print(f"[touch] reading {port}")
                    while self.running:
                        line = ser.readline().decode("ascii", "ignore").strip().lower()
                        if line in ON:
                            self._down = True
                            self._down_until = time.time() + LATCH_S
                        elif line in OFF:
                            self._down = False
            except (serial.SerialException, OSError) as e:
                if self.connected:
                    print(f"[touch] lost {port} ({e}); reconnecting")
                self.connected, self._down = False, False
                time.sleep(2)

    def status(self):
        return {"port": self.port, "connected": self.connected, "down": self.down, "error": self.error}
