// ============================================================================
// AQUASHIELD PRO v3.0 - NÚCLEO LOGICO SCADA HYBRID
// ============================================================================

// --- Configuración e Infraestructura MQTT ---
const BROKER_URL = 'wss://test.mosquitto.org:8081';
const TOPIC_TELEMETRIA = 'aquashield/scada/telemetria';
const TOPIC_BOMBA = 'aquashield/scada/bomba';

// --- Parámetros Críticos Industriales ---
const CRITICAL_SOIL_HUMIDITY = 40.0; // Umbral de inundación en suelo
const AI_GRADIENT_THRESHOLD = 15.0;  // Disparo analítico por subida violenta

// --- Estados del Núcleo de Software ---
let actualReadings = { s1: 0, s2: 0, s3: 0, s4_t: 0, s4_h: 0, s5_t: 0, s5_h: 0, s6_t: 0, s6_h: 0 };
let pastReadings = { s1: 0, s2: 0, s3: 0 };
let hardwareHealth = { bomba: 1, s1: 1, s2: 1, s3: 1, s4: 1, s5: 1, s6: 1 }; // 1=ONLINE, 0=OFFLINE

let pumpActive = true;
let systemInCrisis = false;
let autoMitigationEnabled = true;

const zoneNames = {
    s1: 'Baño Principal (Suelo)',
    s2: 'Cocina / Logia (Suelo)',
    s3: 'Lavandería (Suelo)',
    s4: 'Matriz Patio (Ambiente)',
    s5: 'Sótano Válvulas (Ambiente)',
    s6: 'Calefactor Termo (Ambiente)'
};

// ============================================================================
// INTERRUPTOR DE PESTAÑAS RESPONSIVO (SINGLE PAGE APPLICATION)
// ============================================================================
const tabs = ['inicio', 'telemetria', 'control', 'ia'];
tabs.forEach(tabId => {
    document.getElementById(`nav-${tabId}`).addEventListener('click', () => {
        tabs.forEach(id => {
            document.getElementById(`page-${id}`).classList.add('hidden');
            document.getElementById(`nav-${id}`).className = "py-3.5 border-b-2 border-transparent text-slate-400 tracking-wide uppercase transition-all";
        });
        document.getElementById(`page-${tabId}`).classList.remove('hidden');
        document.getElementById(`nav-${tabId}`).className = "py-3.5 border-b-2 border-techBlue text-techBlue tracking-wide uppercase transition-all font-bold";
    });
});

// ============================================================================
// CONEXIÓN Y EVENTOS DE CLIENTE MQTT
// ============================================================================
const client = mqtt.connect(BROKER_URL);

client.on('connect', () => {
    document.getElementById('led-broker').className = "w-2 h-2 bg-emerald-500";
    document.getElementById('txt-broker').innerText = "MQTT: ONLINE";
    document.getElementById('txt-broker').className = "text-emerald-400";
    
    client.subscribe(TOPIC_TELEMETRIA);
    client.subscribe(TOPIC_BOMBA);
    
    injectSystemLog('SISTEMA', 'Inicialización SCADA exitosa. Enlace de datos establecido de forma nominal.');
});

client.on('close', () => {
    document.getElementById('led-broker').className = "w-2 h-2 bg-rose-500 animate-pulse";
    document.getElementById('txt-broker').innerText = "MQTT: CAÍDO / RECONECTANDO";
    document.getElementById('txt-broker').className = "text-rose-500";
});

client.on('message', (topic, message) => {
    const payload = message.toString();
    
    if (topic === TOPIC_TELEMETRIA) {
        parseIncomingTelemetry(payload);
    } else if (topic === TOPIC_BOMBA) {
        pumpActive = (payload === 'ON');
        refreshPumpUI();
    }
});

// ============================================================================
// PROCESAMIENTO Y PARSEO DE TELEMETRÍA COMPLEJA
// ============================================================================
/*
  Estructura esperada de JSON enviado por el ESP32:
  {
    "s1": 12.4, "s2": 8.1, "s3": 5.0,
    "s4_t": 23.5, "s4_h": 50.1,
    "s5_t": 20.2, "s5_h": 62.0,
    "s6_t": 55.4, "s6_h": 33.1,
    "pwr": { "bomba":1, "s1":1, "s2":1, "s3":1, "s4":1, "s5":1, "s6":1 }
  }
*/
function parseIncomingTelemetry(rawString) {
    try {
        const data = JSON.parse(rawString);
        
        // --- Procesamiento de Salud Eléctrica/Alimentación ---
        if (data.pwr) {
            hardwareHealth = { ...hardwareHealth, ...data.pwr };
            refreshDiagnosticsTablePower();
        }

        // --- Procesamiento Hidráulico (Suelo S01, S02, S03) ---
        for (let i = 1; i <= 3; i++) {
            const key = `s${i}`;
            if (data[key] !== undefined && hardwareHealth[key] === 1) {
                const value = parseFloat(data[key]);
                actualReadings[key] = value;
                
                // Actualizar interfaz Telemetría (Textos y Barras)
                document.getElementById(`${key}-valor`).innerText = value.toFixed(1);
                document.getElementById(`${key}-barra`).style.width = `${Math.min(value, 100)}%`;
                document.getElementById(`diag-${key}-lec`).innerText = `${value.toFixed(1)}%`;
                
                const ledNode = document.getElementById(`${key}-led`);
                const barNode = document.getElementById(`${key}-barra`);
                
                // Evaluación de Inundación Crítica por Sensor
                if (value >= CRITICAL_SOIL_HUMIDITY) {
                    ledNode.className = "w-2 h-2 rounded-full bg-rose-500 animate-ping";
                    barNode.classList.replace('bg-techBlue', 'bg-rose-500');
                    executeMitigationProtocol(zoneNames[key], value);
                } else {
                    ledNode.className = "w-2 h-2 rounded-full bg-emerald-500";
                    barNode.classList.replace('bg-rose-500', 'bg-techBlue');
                }

                // Alimentar motor predictivo IA si existe historial base
                if (pastReadings[key] > 0 && !systemInCrisis) {
                    runPredictiveAnalytics(key, pastReadings[key], value);
                }
                pastReadings[key] = value;
            }
        }

        // --- Procesamiento Climático Ambiental (DHT S04, S05, S06) ---
        for (let i = 4; i <= 6; i++) {
            const tKey = `s${i}_t`;
            const hKey = `s${i}_h`;
            const sensorId = `s${i}`;
            
            if (data[tKey] !== undefined && data[hKey] !== undefined && hardwareHealth[sensorId] === 1) {
                actualReadings[tKey] = parseFloat(data[tKey]);
                actualReadings[hKey] = parseFloat(data[hKey]);
                
                // Actualizar interfaz estructural
                document.getElementById(`s${i}-temp`).innerText = `${actualReadings[tKey].toFixed(1)}°C`;
                document.getElementById(`s${i}-hum`).innerText = `${actualReadings[hKey].toFixed(1)}%`;
                document.getElementById(`s${i}-led`).className = "w-2 h-2 rounded-full bg-emerald-500";
                document.getElementById(`diag-${sensorId}-lec`).innerText = `${actualReadings[tKey].toFixed(1)}°C | ${actualReadings[hKey].toFixed(1)}%`;
            }
        }
        
        evaluateGlobalShieldState();

    } catch (e) {
        console.error("Error crítico de procesamiento en string SCADA:", e);
    }
}

// ============================================================================
// MOTOR DE INTELIGENCIA PREDICTIVA (IA)
// ============================================================================
function runPredictiveAnalytics(sensorId, before, after) {
    const delta = after - before;
    
    if (delta > 0) {
        document.getElementById('ia-gradiente').innerText = `+${delta.toFixed(1)} %/s`;
    }

    if (delta >= AI_GRADIENT_THRESHOLD) {
        document.getElementById('ia-barra-riesgo').className = "bg-amber-500 h-full transition-all duration-300";
        document.getElementById('ia-barra-riesgo').style.width = "65%";
        
        document.getElementById('resumen-anomalias').innerText = "1 Alerta IA";
        document.getElementById('resumen-anomalias').className = "text-sm font-bold text-amber-400 block mt-1";
        
        injectSystemLog('PREDICCIÓN', `Anomalía por tasa de cambio acelerada en ${zoneNames[sensorId]}: Subida repentina de +${delta.toFixed(1)}% registrada.`);
        
        // Modificar el escudo global a advertencia si no está en crisis letal
        if (!systemInCrisis) {
            setShieldStyle('warning');
        }
    }
}

// ============================================================================
// ESCUDO DE INICIO INTELIGENTE Y ACTUALIZACIÓN SCADA
// ============================================================================
function evaluateGlobalShieldState() {
    if (systemInCrisis) {
        setShieldStyle('crisis');
    } else {
        // Verificar si hay algún sensor desconectado eléctricamente
        const offlineCount = Object.values(hardwareHealth).filter(h => h === 0).length;
        if (offlineCount > 0) {
            setShieldStyle('warning');
            document.getElementById('escudo-titulo').innerText = "HARDWARE CON FALLA";
            document.getElementById('escudo-subtitulo').innerText = `${offlineCount} Nodos Eléctricos 0V`;
        } else {
            // Verificar si el contador de alertas IA está activo, de lo contrario normal.
            const anomaliasTxt = document.getElementById('resumen-anomalias').innerText;
            if (!anomaliasTxt.includes('Alerta')) {
                setShieldStyle('nominal');
            }
        }
    }
}

function setShieldStyle(mode) {
    const container = document.getElementById('escudo-contenedor');
    const icon = document.getElementById('escudo-icon');
    const title = document.getElementById('escudo-titulo');
    const subtitle = document.getElementById('escudo-subtitulo');
    
    if (mode === 'crisis') {
        container.className = "w-48 h-48 md:w-56 md:h-56 rounded-full bg-rose-950/40 border-2 border-rose-500 flex flex-col items-center justify-center shadow-2xl shadow-rose-950/80 p-6 text-center animate-bounce";
        icon.className = "w-20 h-20 md:w-24 md:h-24 text-rose-500";
        title.innerText = "CRISIS INTERRUMPIDA";
        title.className = "text-sm font-bold tracking-widest text-rose-400 uppercase mt-4";
        subtitle.innerText = "SUMINISTRO BLOQUEADO POR FUGA";
        subtitle.className = "text-[10px] text-rose-500 font-mono uppercase mt-1 tracking-wider font-bold";
    } else if (mode === 'warning') {
        container.className = "w-48 h-48 md:w-56 md:h-56 rounded-full bg-amber-950/20 border border-amber-500/50 flex flex-col items-center justify-center shadow-2xl shadow-amber-950/40 p-6 text-center";
        icon.className = "w-20 h-20 md:w-24 md:h-24 text-amber-500";
        title.innerText = "ADVERTENCIA ACTIVA";
        title.className = "text-sm font-bold tracking-widest text-amber-400 uppercase mt-4";
        subtitle.innerText = "REVISAR PROTOCOLO DE HARDWARE";
        subtitle.className = "text-[10px] text-amber-500 font-mono uppercase mt-1 tracking-wider";
    } else {
        container.className = "w-48 h-48 md:w-56 md:h-56 rounded-full bg-emerald-950/20 border border-emerald-500/30 flex flex-col items-center justify-center shadow-2xl shadow-emerald-950/50 p-6 text-center animate-pulse";
        icon.className = "w-20 h-20 md:w-24 md:h-24 text-emerald-500";
        title.innerText = "SISTEMA PROTEGIDO";
        title.className = "text-sm font-bold tracking-widest text-white uppercase mt-4";
        subtitle.innerText = "Flujo Nominal Seguro";
        subtitle.className = "text-[10px] text-emerald-400 font-mono uppercase mt-1 tracking-wider";
    }
}

// ============================================================================
// DIAGNÓSTICO DE DOS PARÁMETROS: CONTROL DE ALIMENTACIÓN (ONLINE/OFFLINE)
// ============================================================================
function refreshDiagnosticsTablePower() {
    // Procesar fila por fila de los 6 sensores y bomba
    const components = ['bomba', 's1', 's2', 's3', 's4', 's5', 's6'];
    components.forEach(id => {
        const pwrLabel = document.getElementById(`diag-${id}-pwr`);
        const statusNode = document.getElementById(`${id}-led`); // Puede no existir en la bomba
        
        if (hardwareHealth[id] === 1) {
            pwrLabel.className = "bg-emerald-950 text-emerald-400 px-2 py-0.5 rounded text-[10px] font-bold border border-emerald-900/50";
            pwrLabel.innerText = id === 'bomba' ? "220V / ONLINE" : "5V / ONLINE";
        } else {
            pwrLabel.className = "bg-rose-950 text-rose-400 px-2 py-0.5 rounded text-[10px] font-bold border border-rose-900/50 animate-pulse";
            pwrLabel.innerText = "0V / DESCONECTADO";
            
            // Si el sensor está sin alimentación, forzar interfaz a marcar alerta o apagado
            if (id !== 'bomba') {
                document.getElementById(`diag-${id}-lec`).innerText = "FALLA HARDWARE";
                document.getElementById(`diag-${id}-lec`).className = "py-2.5 text-right font-bold text-rose-500";
                if (statusNode) statusNode.className = "w-2 h-2 rounded-full bg-rose-600";
            }
            
            if (id === 'bomba') {
                document.getElementById(`diag-bomba-lec`).innerText = "ERR_PWR";
                document.getElementById(`diag-bomba-lec`).className = "py-2.5 text-right font-bold text-rose-500";
            }
        }
    });
}

// ============================================================================
// SISTEMA DE MITIGACIÓN MANUAL Y AUTOMÁTICA DE LA BOMBA
// ============================================================================
const actionBtn = document.getElementById('btn-bomba-accion');
const toggleMitigation = document.getElementById('toggle-mitigacion');

toggleMitigation.addEventListener('change', () => {
    autoMitigationEnabled = toggleMitigation.checked;
    document.getElementById('resumen-modo').innerText = autoMitigationEnabled ? "AUTOMÁTICO" : "100% MANUAL";
    document.getElementById('resumen-modo').className = autoMitigationEnabled ? "text-sm font-bold text-techBlue block mt-1 uppercase" : "text-sm font-bold text-amber-500 block mt-1 uppercase";
    injectSystemLog('SISTEMA', `Modo de mitigación de crisis reconfigurado a: ${autoMitigationEnabled ? 'AUTOMÁTICO' : 'MANUAL CONTROL OPERADOR'}`);
});

actionBtn.addEventListener('click', () => {
    if (systemInCrisis) {
        // Rearme manual de crisis por el operador
        systemInCrisis = false;
        document.getElementById('resumen-anomalias').innerText = "0 Incidentes";
        document.getElementById('resumen-anomalias').className = "text-sm font-bold text-slate-400 block mt-1";
        document.getElementById('ia-barra-riesgo').className = "bg-emerald-500 h-full transition-all duration-300";
        document.getElementById('ia-barra-riesgo').style.width = "5%";
        injectSystemLog('SISTEMA', 'Rearme manual de planta ejecutado por el operador. Desbloqueando actuadores.');
    }

    const command = pumpActive ? 'OFF' : 'ON';
    client.publish(TOPIC_BOMBA, command, { retain: true });
});

function executeMitigationProtocol(zone, leakageValue) {
    if (autoMitigationEnabled && !systemInCrisis) {
        systemInCrisis = true;
        
        // Publicar orden de corte de inmediato
        client.publish(TOPIC_BOMBA, 'OFF', { retain: true });
        
        injectSystemLog('CRÍTICO', `BOMBA ABORTADA AUTOMÁTICAMENTE: Inundación crítica detectada en ${zone} superando límites fijados (${leakageValue.toFixed(1)}%). Suministro cerrado.`);
        
        refreshPumpUI();
        evaluateGlobalShieldState();
    }
}

function refreshPumpUI() {
    const stateTxt = document.getElementById('txt-bomba-estado');
    const powerTxt = document.getElementById('txt-bomba-potencia');
    const resBomba = document.getElementById('resumen-bomba');
    const diagBombaLec = document.getElementById('diag-bomba-lec');
    
    if (systemInCrisis) {
        actionBtn.className = "w-full bg-rose-700 hover:bg-rose-600 text-white font-bold text-xs py-3 px-4 rounded tracking-widest uppercase transition-colors shadow-md animate-shake";
        actionBtn.innerText = "REARMAR NÚCLEO CONTROL";
        stateTxt.innerText = "SITUACIÓN: BLOQUEADA POR EMERGENCIA";
        stateTxt.className = "text-[10px] font-mono text-rose-500 font-bold uppercase tracking-widest";
        powerTxt.innerText = "Consumo Eléctrico Estimado: 0W [0.0A] (Relé Abierto)";
        resBomba.innerText = "BLOQUEADA";
        resBomba.className = "text-sm font-bold text-rose-500 block mt-1 uppercase";
        diagBombaLec.innerText = "CRISIS";
        diagBombaLec.className = "py-2.5 text-right font-bold text-rose-500";
    } else if (pumpActive) {
        actionBtn.className = "w-full bg-slate-700 hover:bg-slate-600 text-white font-bold text-xs py-3 px-4 rounded tracking-widest uppercase transition-colors shadow-md";
        actionBtn.innerText = "APAGAR Suministro";
        stateTxt.innerText = "SITUACIÓN: ACTIVA / FLUJO COMPLETO";
        stateTxt.className = "text-[10px] font-mono text-emerald-400 font-bold uppercase tracking-widest";
        powerTxt.innerText = "Consumo Eléctrico Estimado: 240W [5.2A]";
        resBomba.innerText = "ACTIVADA";
        resBomba.className = "text-sm font-bold text-emerald-400 block mt-1 uppercase";
        diagBombaLec.innerText = "ON";
        diagBombaLec.className = "py-2.5 text-right font-bold text-emerald-400";
    } else {
        actionBtn.className = "w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs py-3 px-4 rounded tracking-widest uppercase transition-colors shadow-md";
        actionBtn.innerText = "ENCENDER Suministro";
        stateTxt.innerText = "SITUACIÓN: APAGADA POR OPERADOR";
        stateTxt.className = "text-[10px] font-mono text-slate-400 font-bold uppercase tracking-widest";
        powerTxt.innerText = "Consumo Eléctrico Estimado: 5W [0.1A] (Standby)";
        resBomba.innerText = "DETENIDA";
        resBomba.className = "text-sm font-bold text-slate-400 block mt-1 uppercase";
        diagBombaLec.innerText = "OFF";
        diagBombaLec.className = "py-2.5 text-right font-bold text-slate-400";
    }
}

// ============================================================================
// REGISTRO DE EVENTOS CRONOLÓGICOS (LIBRO DE ACTAS)
// ============================================================================
function injectSystemLog(level, phrase) {
    const logBox = document.getElementById('historial-logs');
    
    // Remover mensaje por defecto inicial
    if (logBox.querySelector('.text-center')) {
        logBox.innerHTML = '';
    }
    
    const timestamp = new Date().toLocaleTimeString();
    let wrapperClass = "bg-navy-light p-3 rounded border font-mono text-[11px] border-slate-800 transition-all ";
    let badgeClass = "";
    let bodyClass = "text-slate-300";
    
    switch (level) {
        case 'CRÍTICO':
            wrapperClass += "border-l-4 border-l-rose-500 bg-rose-950/10 border-rose-900/40";
            badgeClass = "text-rose-400 font-bold";
            bodyClass = "text-rose-200 font-medium";
            break;
        case 'PREDICCIÓN':
            wrapperClass += "border-l-4 border-l-amber-500 bg-amber-950/10 border-amber-900/30";
            badgeClass = "text-amber-400 font-bold";
            bodyClass = "text-amber-100";
            break;
        case 'SISTEMA':
        default:
            wrapperClass += "border-l-4 border-l-techBlue bg-slate-900/20";
            badgeClass = "text-techBlue font-bold";
            break;
    }
    
    const row = document.createElement('div');
    row.className = wrapperClass;
    row.innerHTML = `
        <div class="flex justify-between text-[9px] text-slate-500 mb-1">
            <span class="${badgeClass}">[SYS_${level}]</span>
            <span>${timestamp}</span>
        </div>
        <p class="${bodyClass}">${phrase}</p>
    `;
    
    logBox.insertBefore(row, logBox.firstChild);
}

// ============================================================================
// FUNCIONES DE DEPURACIÓN / SIMULACIÓN PARA PRUEBAS (EXPENDED EN CONSOLA)
// ============================================================================
// Puedes llamar a esta función desde la consola F12 de Edge para probar la app híbrida
window.simularTelemetria = function(humSuelo, tempAmb) {
    const payloadSimulado = {
        s1: humSuelo, s2: 12.0, s3: 10.5,
        s4_t: tempAmb, s4_h: 45.2,
        s5_t: 18.0, s5_h: 55.0,
        s6_t: 40.0, s6_h: 22.0,
        pwr: { bomba: 1, s1: 1, s2: 1, s3: 1, s4: 1, s5: 1, s6: 1 }
    };
    parseIncomingTelemetry(JSON.stringify(payloadSimulado));
};

window.simularFallaElectrica = function(idComponente, estadoEnergia) {
    const pwrBlock = {};
    pwrBlock[idComponente] = estadoEnergia; // 0 = Desconectado, 1 = Conectado
    parseIncomingTelemetry(JSON.stringify({ pwr: pwrBlock }));
};