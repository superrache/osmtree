// Last known positions, used to pick a regional flora for the Pl@ntNet identification
// (module state, like the Overpass cache: written by MapTab, read by IdentifierTab, no rendering involved)

export type LngLat = { lng: number, lat: number }

type DevicePosition = LngLat & { time: number }

const devicePositionMaxAgeMs = 10 * 60 * 1000 // 10 min: further, the user may have moved a lot
const devicePositionTimeoutMs = 5000

let devicePosition: DevicePosition | null = null
let mapCenter: LngLat | null = null

// from the GeolocateControl of the map, or from a request below
export const setDevicePosition = (position: LngLat) => {
    devicePosition = { lng: position.lng, lat: position.lat, time: Date.now() }
}

export const setMapCenter = (center: LngLat) => {
    mapCenter = { lng: center.lng, lat: center.lat }
}

const isFresh = (position: DevicePosition | null): position is DevicePosition =>
    position !== null && Date.now() - position.time < devicePositionMaxAgeMs

// asks the device only if the permission is already granted: no prompt during an identification
const requestDevicePosition = async (): Promise<LngLat | null> => {
    if (!('geolocation' in navigator) || navigator.permissions === undefined) return null
    try {
        const status = await navigator.permissions.query({ name: 'geolocation' })
        if (status.state !== 'granted') return null
        return await new Promise<LngLat | null>((resolve) => {
            navigator.geolocation.getCurrentPosition(
                (pos) => resolve({ lng: pos.coords.longitude, lat: pos.coords.latitude }),
                () => resolve(null),
                { maximumAge: devicePositionMaxAgeMs, timeout: devicePositionTimeoutMs }
            )
        })
    } catch (error) {
        console.error('geolocation unavailable', error)
        return null
    }
}

// the device position if known, else the map center, else null (Pl@ntNet then uses all the floras)
export const getIdentificationPosition = async (): Promise<LngLat | null> => {
    if (isFresh(devicePosition)) return devicePosition
    const position = await requestDevicePosition()
    if (position !== null) {
        setDevicePosition(position)
        return position
    }
    return mapCenter
}
