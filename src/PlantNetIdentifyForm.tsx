import { ChangeEvent, useEffect, useRef, useState } from 'react'
import cameraImg from './assets/camera.svg'
import poweredByPlantNetImg from './assets/powered-by-plantnet-dark.svg'
import './PlantNetIdentifyForm.css'
import { PlantNetIdentifyFormProps, PlantNetPhoto } from './types'
import { organs } from './consts'
import { t } from './i18n'

export const maxPhotos = 5 // Pl@ntNet accepts up to 5 images per identification

type Photo = PlantNetPhoto & {
    id: number
    preview: string // object URL, revoked on removal
}

const PlantNetIdentifyForm = ({onIdentify, isLoading}: PlantNetIdentifyFormProps) => {
    // organ given to the next photos
    const [organ, setOrgan] = useState<string>(Object.keys(organs)[0])
    const [photos, setPhotos] = useState<Photo[]>([])
    // photo whose organ is edited by the organ selector
    const [selectedPhotoId, setSelectedPhotoId] = useState<number | null>(null)
    const nextPhotoId = useRef(0)

    // object URLs still alive when unmounting
    const photosRef = useRef<Photo[]>(photos)
    useEffect(() => {
        photosRef.current = photos
    }, [photos])
    useEffect(() => () => photosRef.current.forEach((photo) => URL.revokeObjectURL(photo.preview)), [])

    const selectedPhoto = photos.find((photo) => photo.id === selectedPhotoId)
    const isFull = photos.length >= maxPhotos

    const onFileInput = (e: ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files ?? []).slice(0, maxPhotos - photos.length)
        e.target.value = '' // the same file can be chosen again
        if (files.length === 0) return
        const added = files.map((file) => ({
            id: nextPhotoId.current++,
            file: file,
            organ: organ,
            preview: URL.createObjectURL(file)
        }))
        setPhotos([...photos, ...added])
        setSelectedPhotoId(null)
    }

    const removePhoto = (id: number) => {
        const photo = photos.find((p) => p.id === id)
        if (photo) URL.revokeObjectURL(photo.preview)
        setPhotos(photos.filter((p) => p.id !== id))
        if (selectedPhotoId === id) setSelectedPhotoId(null)
    }

    const onPhotoClick = (id: number) => {
        setSelectedPhotoId(selectedPhotoId === id ? null : id)
    }

    const onOrganClick = (oid: string) => {
        if (selectedPhoto) { // edit the organ of the selected photo
            setPhotos(photos.map((p) => p.id === selectedPhoto.id ? { ...p, organ: oid } : p))
        } else { // organ of the next photos
            setOrgan(oid)
        }
    }

    const handleIdentify = () => {
        if (photos.length > 0) {
            onIdentify({ photos: photos.map(({file, organ}) => ({ file, organ })) })
        }
    }

    const displayedOrgan = selectedPhoto?.organ ?? organ

    return (
        <>
            <div className="pictures">
                <div className="camera">
                    {/* the label opens the (hidden) file input: no <button> around it */}
                    <label className={`camera_button ${isFull ? 'camera_button_disabled' : ''}`}
                        htmlFor='camera_input'>
                        <img src={cameraImg} />
                    </label>
                    <input id="camera_input" type="file"
                        name="picture" accept='image/*'
                        capture="environment"
                        multiple
                        disabled={isFull}
                        onChange={onFileInput} />
                </div>
                {photos.length > 0 && <div className="picture_list">
                    {photos.map((photo) => (
                        <div key={photo.id}
                            className={`picture_preview ${photo.id === selectedPhotoId ? 'picture_selected' : ''}`}
                            onClick={() => onPhotoClick(photo.id)}>
                            <img className="picture_image" src={photo.preview} />
                            <img className="picture_organ" src={organs[photo.organ]?.icon}
                                alt={organs[photo.organ]?.label} title={organs[photo.organ]?.label} />
                            <button className="picture_remove"
                                aria-label={t('identify.removePhoto')}
                                title={t('identify.removePhoto')}
                                onClick={(e) => {
                                    e.stopPropagation()
                                    removePhoto(photo.id)
                                }}>×</button>
                        </div>
                    ))}
                </div>}
            </div>
            {isFull && <div className="pictures_hint">{t('identify.maxPhotos', { max: maxPhotos })}</div>}

            <div className="pictures_hint">
                {selectedPhoto ? t('identify.selectedPhotoOrgan') : t('identify.nextPhotosOrgan')}
            </div>
            <div className="things">
                {Object.entries(organs).map(([oid, org]) => {
                    return (
                        <div className="thing" key={oid}
                                style={{opacity: oid === displayedOrgan ? 1 : 0.5}}
                                onClick={() => onOrganClick(oid)}>
                            <img src={org.icon} width='50' />
                            {org.label}
                        </div>
                    )
                })}
            </div>

            <div id="buttons">
                <button onClick={handleIdentify} disabled={photos.length === 0 || isLoading}>{t('identify.button')}</button>
            </div>
            <div className='plantnet_mention'>
                <a href="https://plantnet.org/" target="blank"><img src={poweredByPlantNetImg} width='200' /></a>
                <br/>
                <span>{t('identify.plantnetMention')}</span>
            </div>
        </>
    )
}

export default PlantNetIdentifyForm
