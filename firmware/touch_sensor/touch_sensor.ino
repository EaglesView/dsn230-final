// Capteur de toucher pour l'oeil (Sursaut / Bouderie).
// Circuit Playground Express (Adafruit), branché en USB au PC qui fait tourner
// le serveur caméra (tools/camera/server.py lit ce port avec touch_serial.py).
//
// Basé sur dump/envoie_CPX/envoie_CPX.ino, avec deux changements:
//  - une ligne seulement quand l'état change ("1" touché, "0" relâché), plus
//    un rappel toutes les 1 s, au lieu de milliers de "0" par seconde;
//  - 115200 bauds, comme le serveur (sur la CPX l'USB est natif et la vitesse
//    est ignorée, mais autant que les deux disent la même chose).
// Le serveur trouve la carte tout seul (vendeur USB Adafruit 0x239A).
// Fermer le moniteur série de l'IDE Arduino avant de lancer le serveur:
// un seul programme à la fois peut ouvrir le port.

#include <Adafruit_CircuitPlayground.h>

const uint8_t PIN_TOUCH = A1;     // pastille capacitive
const int SEUIL = 500;            // readCap() au-dessus = touché (à ajuster sur place)
const unsigned long RAPPEL_MS = 1000;

bool touche = false;
unsigned long dernierEnvoi = 0;

void setup() {
  Serial.begin(115200);
  CircuitPlayground.begin();
}

void loop() {
  bool maintenant = CircuitPlayground.readCap(PIN_TOUCH) > SEUIL;
  unsigned long t = millis();

  if (maintenant != touche || t - dernierEnvoi >= RAPPEL_MS) {
    touche = maintenant;
    dernierEnvoi = t;
    Serial.println(touche ? "1" : "0");
    CircuitPlayground.setPixelColor(0, touche ? 0x300000 : 0x000000); // témoin rouge
  }
  delay(20);
}
