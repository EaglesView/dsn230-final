#include <Adafruit_CircuitPlayground.h> // Inclut la bibliothèque du Circuit Playground

void setup() {
  Serial.begin(9600); // Initialise le moniteur série
  CircuitPlayground.begin(); // Initialise le Circuit Playground
}

void loop() {
  int valeur = CircuitPlayground.readCap(A1); // Lit la valeur capacitive sur A1

  if (valeur > 500) { // Vérifie si A1 est touché
    Serial.println("1"); // Affiche le message dans le moniteur série
    delay(300); // Attend 300 ms
  } else {
    Serial.println("0");
  }
}
