import dgram from 'dgram';
import http from 'http';
import https from 'https';
import os from 'os';

const discoveredDevicesCache = new Map(); // id -> device metadata

function decodeXmlEntities(str = '') {
    return String(str)
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'");
}

function escapeXml(str = '') {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

export function formatHhMmSs(totalSeconds = 0) {
    const clean = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const h = Math.floor(clean / 3600);
    const m = Math.floor((clean % 3600) / 60);
    const s = clean % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

export function parseHhMmSs(timeStr = '') {
    const m = String(timeStr || '').trim().match(/^(\d+):(\d{1,2}):(\d{1,2})/);
    if (!m) return 0;
    return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseInt(m[3], 10);
}

function fetchHttpText(urlStr, timeoutMs = 2500) {
    return new Promise((resolve) => {
        try {
            const client = urlStr.startsWith('https://') ? https : http;
            const req = client.get(urlStr, { timeout: timeoutMs }, (res) => {
                if (res.statusCode >= 400) {
                    res.resume();
                    resolve(null);
                    return;
                }
                let body = '';
                res.on('data', (chunk) => {
                    if (body.length < 131072) body += chunk.toString('utf8');
                });
                res.on('end', () => resolve(body));
            });
            req.on('error', () => resolve(null));
            req.on('timeout', () => {
                try { req.destroy(); } catch (_) {}
                resolve(null);
            });
        } catch (_) {
            resolve(null);
        }
    });
}

function soapRequest(controlUrl, serviceType, action, bodyXml = '', timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
        try {
            const u = new URL(controlUrl);
            const envelope = `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:${action} xmlns:u="${serviceType}">${bodyXml}</u:${action}>
  </s:Body>
</s:Envelope>`;
            const payload = Buffer.from(envelope, 'utf8');
            const req = http.request(
                u,
                {
                    method: 'POST',
                    timeout: timeoutMs,
                    headers: {
                        'Content-Type': 'text/xml; charset="utf-8"',
                        'SOAPACTION': `"${serviceType}#${action}"`,
                        'Content-Length': payload.length,
                        'Connection': 'close'
                    }
                },
                (res) => {
                    let data = '';
                    res.on('data', (d) => { data += d.toString('utf8'); });
                    res.on('end', () => {
                        if (res.statusCode >= 200 && res.statusCode < 300) {
                            resolve(data);
                        } else {
                            const fault = extractXmlTag(data, 'errorDescription') || extractXmlTag(data, 'faultstring') || `HTTP ${res.statusCode}`;
                            reject(new Error(`DLNA ${action} falhou: ${fault}`));
                        }
                    });
                }
            );
            req.on('error', reject);
            req.on('timeout', () => req.destroy(new Error(`Timeout na TV durante ${action}`)));
            req.write(payload);
            req.end();
        } catch (err) {
            reject(err);
        }
    });
}

function extractXmlTag(xml = '', tagName = '') {
    if (!xml || !tagName) return '';
    const re = new RegExp(`<(?:[\\w-]+:)?${tagName}[^>]*>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${tagName}>`, 'i');
    const m = xml.match(re);
    return m ? decodeXmlEntities(m[1].trim()) : '';
}

function resolveServiceUrl(baseOrigin, basePath, controlUrl) {
    if (!controlUrl) return '';
    if (/^https?:\/\//i.test(controlUrl)) return controlUrl;
    if (controlUrl.startsWith('/')) return `${baseOrigin}${controlUrl}`;
    const dir = basePath.endsWith('/') ? basePath : `${basePath.replace(/[^/]*$/, '')}`;
    return `${baseOrigin}${dir}${controlUrl}`;
}

async function parseDeviceDescription(locationUrl) {
    const xml = await fetchHttpText(locationUrl, 2500);
    if (!xml) return null;

    const u = new URL(locationUrl);
    const urlBaseRaw = extractXmlTag(xml, 'URLBase');
    let baseOrigin = u.origin;
    let basePath = u.pathname;
    if (urlBaseRaw) {
        try {
            const bu = new URL(urlBaseRaw);
            baseOrigin = bu.origin;
            basePath = bu.pathname;
        } catch (_) {}
    }

    const serviceBlocks = xml.match(/<service>[\s\S]*?<\/service>/gi) || [];
    let avTransportUrl = '';
    let renderingControlUrl = '';
    let connectionManagerUrl = '';

    for (const block of serviceBlocks) {
        const sType = extractXmlTag(block, 'serviceType');
        const cUrl = resolveServiceUrl(baseOrigin, basePath, extractXmlTag(block, 'controlURL'));
        if (/AVTransport/i.test(sType) && cUrl) avTransportUrl = cUrl;
        else if (/RenderingControl/i.test(sType) && cUrl) renderingControlUrl = cUrl;
        else if (/ConnectionManager/i.test(sType) && cUrl) connectionManagerUrl = cUrl;
    }

    if (!avTransportUrl) return null;

    const udn = extractXmlTag(xml, 'UDN') || `dlna-${u.hostname}:${u.port}`;
    const friendlyName = extractXmlTag(xml, 'friendlyName') || `Smart TV (${u.hostname})`;
    const manufacturer = extractXmlTag(xml, 'manufacturer') || '';
    const modelName = extractXmlTag(xml, 'modelName') || '';
    const modelDesc = extractXmlTag(xml, 'modelDescription') || '';

    let brandHint = manufacturer;
    const brandMatch = modelDesc.match(/brand=([^\r\n]+)/i);
    if (brandMatch) {
        const b = brandMatch[1].trim().toLowerCase();
        if (b === 'tos') brandHint = 'Toshiba / VIDAA';
        else if (b === 'his') brandHint = 'Hisense / VIDAA';
    }

    let supportsMkv = true;
    let supportsMp4 = true;
    let sinkProtocols = '';
    if (connectionManagerUrl) {
        try {
            const protoXml = await soapRequest(
                connectionManagerUrl,
                'urn:schemas-upnp-org:service:ConnectionManager:1',
                'GetProtocolInfo',
                '',
                2000
            );
            sinkProtocols = extractXmlTag(protoXml, 'Sink');
            if (sinkProtocols) {
                supportsMkv = /video\/(x-matroska|mkv)/i.test(sinkProtocols);
                supportsMp4 = /video\/mp4/i.test(sinkProtocols);
            }
        } catch (_) {}
    }

    const device = {
        id: udn,
        type: 'dlna',
        name: friendlyName,
        ip: u.hostname,
        port: Number(u.port) || 80,
        manufacturer: brandHint || manufacturer || 'Smart TV',
        modelName,
        location: locationUrl,
        avTransportUrl,
        renderingControlUrl,
        connectionManagerUrl,
        supportsMkv,
        supportsMp4,
        lastSeenAt: Date.now()
    };

    discoveredDevicesCache.set(device.id, device);
    return device;
}

function getLocalLanAddresses() {
    const addrs = [];
    try {
        const nets = os.networkInterfaces();
        for (const key of Object.keys(nets)) {
            for (const net of nets[key]) {
                if (net.family === 'IPv4' && !net.internal) {
                    addrs.push(net.address);
                }
            }
        }
    } catch (_) {}
    return addrs.length > 0 ? addrs : ['0.0.0.0'];
}

function ssdpSearchOnInterface(bindIp, timeoutMs = 2000) {
    return new Promise((resolve) => {
        const locations = new Set();
        let sock;
        try {
            sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
        } catch (_) {
            resolve([]);
            return;
        }

        sock.on('message', (msg) => {
            const txt = msg.toString('utf8');
            const locMatch = txt.match(/LOCATION:\s*(http:\/\/[^\r\n]+)/i);
            if (locMatch) locations.add(locMatch[1].trim());
        });

        sock.on('error', () => {
            try { sock.close(); } catch (_) {}
            resolve(Array.from(locations));
        });

        try {
            sock.bind(0, bindIp === '0.0.0.0' ? undefined : bindIp, () => {
                try {
                    sock.setMulticastTTL(2);
                    const targets = [
                        'urn:schemas-upnp-org:device:MediaRenderer:1',
                        'urn:schemas-upnp-org:service:AVTransport:1'
                    ];
                    for (const st of targets) {
                        const pkt = Buffer.from([
                            'M-SEARCH * HTTP/1.1',
                            'HOST: 239.255.255.250:1900',
                            'MAN: "ssdp:discover"',
                            'MX: 2',
                            `ST: ${st}`,
                            '', ''
                        ].join('\r\n'));
                        sock.send(pkt, 0, pkt.length, 1900, '239.255.255.250');
                    }
                } catch (_) {}
                setTimeout(() => {
                    try { sock.close(); } catch (_) {}
                    resolve(Array.from(locations));
                }, timeoutMs);
            });
        } catch (_) {
            try { sock.close(); } catch (_) {}
            resolve([]);
        }
    });
}

export async function discoverTvDevices({ manualIp = '', timeoutMs = 2000 } = {}) {
    const lanIps = getLocalLanAddresses();
    const searches = lanIps.map(ip => ssdpSearchOnInterface(ip, timeoutMs));
    const locationBatches = await Promise.all(searches);
    const locations = new Set(locationBatches.flat());

    // Se um IP manual for informado, testa portas comuns de descrição DLNA
    const cleanManual = String(manualIp || '').trim();
    if (cleanManual) {
        if (/^https?:\/\//i.test(cleanManual)) {
            locations.add(cleanManual);
        } else {
            const hostOnly = cleanManual.split(':')[0];
            const explicitPort = cleanManual.includes(':') ? cleanManual.split(':')[1] : null;
            const probeCandidates = explicitPort
                ? [`http://${hostOnly}:${explicitPort}/MediaServer/rendererdevicedesc.xml`, `http://${hostOnly}:${explicitPort}/dmr/description.xml`, `http://${hostOnly}:${explicitPort}/description.xml`]
                : [
                    `http://${hostOnly}:18400/MediaServer/rendererdevicedesc.xml`,
                    `http://${hostOnly}:9197/dmr`,
                    `http://${hostOnly}:7676/smp_7_`,
                    `http://${hostOnly}:10243/description.xml`,
                    `http://${hostOnly}:8060/`
                ];
            probeCandidates.forEach(c => locations.add(c));
        }
    }

    const resolved = await Promise.all(Array.from(locations).map(loc => parseDeviceDescription(loc)));
    const valid = resolved.filter(Boolean);

    // Mantém dispositivos vistos recentemente (últimos 5 min) caso SSDP oscile
    const now = Date.now();
    const byId = new Map();
    for (const dev of discoveredDevicesCache.values()) {
        if (now - dev.lastSeenAt < 5 * 60 * 1000) {
            byId.set(dev.id, dev);
        }
    }
    for (const dev of valid) {
        byId.set(dev.id, dev);
    }

    return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function getCachedTvDevice(deviceId) {
    if (!deviceId) return null;
    return discoveredDevicesCache.get(deviceId) || Array.from(discoveredDevicesCache.values()).find(d => d.ip === deviceId) || null;
}

function buildDidlMetadata({ title = 'Cine Lar', mediaUrl, mimeType = 'video/mp4', subtitleUrl = '', poster = '' }) {
    const safeTitle = escapeXml(title || 'Filme');
    const safeUrl = escapeXml(mediaUrl);
    const safeMime = escapeXml(mimeType);
    const protoInfo = `http-get:*:${safeMime}:DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000`;
    const safePoster = poster && /^https?:\/\//i.test(poster) ? `<upnp:albumArtURI>${escapeXml(poster)}</upnp:albumArtURI>` : '';
    const safeSub = subtitleUrl
        ? `<res protocolInfo="http-get:*:text/srt:*">${escapeXml(subtitleUrl)}</res><sec:CaptionInfoEx sec:type="srt" xmlns:sec="http://www.sec.co.kr/">${escapeXml(subtitleUrl)}</sec:CaptionInfoEx>`
        : '';

    return `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:dlna="urn:schemas-dlna-org:metadata-1-0/"><item id="0" parentID="-1" restricted="1"><dc:title>${safeTitle}</dc:title><upnp:class>object.item.videoItem.movie</upnp:class>${safePoster}<res protocolInfo="${protoInfo}">${safeUrl}</res>${safeSub}</item></DIDL-Lite>`;
}

export async function castMediaToDlna(device, { mediaUrl, title = 'Cine Lar', mimeType = 'video/mp4', subtitleUrl = '', poster = '', startSeconds = 0 }) {
    if (!device || !device.avTransportUrl) {
        throw new Error('Dispositivo de TV não possui controle AVTransport DLNA.');
    }

    const avtService = 'urn:schemas-upnp-org:service:AVTransport:1';

    try {
        await soapRequest(device.avTransportUrl, avtService, 'Stop', '<InstanceID>0</InstanceID>', 2500);
    } catch (_) {}

    const didl = buildDidlMetadata({ title, mediaUrl, mimeType, subtitleUrl, poster });
    const setUriBody = `<InstanceID>0</InstanceID><CurrentURI>${escapeXml(mediaUrl)}</CurrentURI><CurrentURIMetaData>${escapeXml(didl)}</CurrentURIMetaData>`;
    await soapRequest(device.avTransportUrl, avtService, 'SetAVTransportURI', setUriBody, 6000);

    await soapRequest(device.avTransportUrl, avtService, 'Play', '<InstanceID>0</InstanceID><Speed>1</Speed>', 6000);

    const startSec = Math.floor(Number(startSeconds) || 0);
    if (startSec > 5) {
        // Aguarda a TV iniciar a reprodução antes de enviar Seek para retomar do ponto salvo
        for (let i = 0; i < 10; i++) {
            await new Promise(r => setTimeout(r, 400));
            try {
                const tInfo = await soapRequest(device.avTransportUrl, avtService, 'GetTransportInfo', '<InstanceID>0</InstanceID>', 2000);
                const tState = extractXmlTag(tInfo, 'CurrentTransportState');
                if (tState === 'PLAYING') {
                    await soapRequest(
                        device.avTransportUrl,
                        avtService,
                        'Seek',
                        `<InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>${formatHhMmSs(startSec)}</Target>`,
                        3500
                    );
                    break;
                }
            } catch (_) {}
        }
    }

    return { success: true };
}

export async function controlDlna(device, action, value = 0) {
    if (!device || !device.avTransportUrl) {
        throw new Error('TV DLNA não encontrada.');
    }
    const avtService = 'urn:schemas-upnp-org:service:AVTransport:1';
    const rcService = 'urn:schemas-upnp-org:service:RenderingControl:1';

    switch (action) {
        case 'play':
            await soapRequest(device.avTransportUrl, avtService, 'Play', '<InstanceID>0</InstanceID><Speed>1</Speed>');
            break;
        case 'pause':
            await soapRequest(device.avTransportUrl, avtService, 'Pause', '<InstanceID>0</InstanceID>');
            break;
        case 'stop':
            await soapRequest(device.avTransportUrl, avtService, 'Stop', '<InstanceID>0</InstanceID>');
            break;
        case 'seek':
            await soapRequest(
                device.avTransportUrl,
                avtService,
                'Seek',
                `<InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>${formatHhMmSs(value)}</Target>`
            );
            break;
        case 'volume':
            if (device.renderingControlUrl) {
                const vol = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
                await soapRequest(
                    device.renderingControlUrl,
                    rcService,
                    'SetVolume',
                    `<InstanceID>0</InstanceID><Channel>Master</Channel><DesiredVolume>${vol}</DesiredVolume>`
                );
            }
            break;
        default:
            throw new Error(`Ação de controle inválida: ${action}`);
    }
    return { success: true };
}

export async function getDlnaPlaybackState(device) {
    if (!device || !device.avTransportUrl) return null;
    const avtService = 'urn:schemas-upnp-org:service:AVTransport:1';
    const rcService = 'urn:schemas-upnp-org:service:RenderingControl:1';

    const [tRes, pRes, vRes] = await Promise.allSettled([
        soapRequest(device.avTransportUrl, avtService, 'GetTransportInfo', '<InstanceID>0</InstanceID>', 2000),
        soapRequest(device.avTransportUrl, avtService, 'GetPositionInfo', '<InstanceID>0</InstanceID>', 2000),
        device.renderingControlUrl
            ? soapRequest(device.renderingControlUrl, rcService, 'GetVolume', '<InstanceID>0</InstanceID><Channel>Master</Channel>', 1500)
            : Promise.resolve('')
    ]);

    const tXml = tRes.status === 'fulfilled' ? tRes.value : '';
    const pXml = pRes.status === 'fulfilled' ? pRes.value : '';
    const vXml = vRes.status === 'fulfilled' ? vRes.value : '';

    if (!tXml && !pXml) return null;

    const transportState = extractXmlTag(tXml, 'CurrentTransportState') || 'UNKNOWN';
    const relTime = extractXmlTag(pXml, 'RelTime');
    const trackDuration = extractXmlTag(pXml, 'TrackDuration');
    const trackUri = extractXmlTag(pXml, 'TrackURI');
    const volumeStr = extractXmlTag(vXml, 'CurrentVolume');

    return {
        transportState,
        position: parseHhMmSs(relTime),
        duration: parseHhMmSs(trackDuration),
        relTime,
        trackDuration,
        trackUri,
        volume: volumeStr !== '' ? Number(volumeStr) : null
    };
}
