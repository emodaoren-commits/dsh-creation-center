// Official MaiYi video model contracts, normalized from the provider's public
// docs data source https://api.maiyiapi.com/api/maiyi/portal/models.
// Read and recorded 2026-12-27. Every model below must be re-audited before
// changing defaults, accepted values or limits. Kept as static data so runtime
// validation does not depend on the portal being reachable.
export const MAIYI_VIDEO_MODELS = Object.freeze({
  "dreamina-seedance-2-5": Object.freeze({
    "id": "dreamina-seedance-2-5",
    "name": "Dreamina Seedance 2.5（麦亿）",
    "officialName": "Dreamina seedance 2.5",
    "docsUrl": "https://api.maiyiapi.com/docs?model=dreamina-seedance-2-5&endpoint=video",
    "checkedAt": "2026-12-27",
    "endpoint": "/v1/videos/generations",
    "statusEndpoint": "/v1/videos/{task_id}",
    "durationField": "seconds",
    "defaultDuration": 4,
    "minDuration": 4,
    "maxDuration": 30,
    "advertisedDurations": [
      5,
      8,
      10,
      15,
      30
    ],
    "defaultResolution": "480p",
    "resolutions": [
      "480p",
      "720p",
      "1080p"
    ],
    "defaultRatio": "16:9",
    "ratios": [
      "1:1",
      "3:4",
      "4:3",
      "9:16",
      "16:9",
      "21:9",
      "adaptive"
    ],
    "supportsGenerateAudio": true,
    "supportsWatermark": true,
    "supportsFirstFrame": true,
    "supportsLastFrame": true,
    "frameRatioRule": "adaptive",
    "frameReferenceExclusive": false,
    "maxRefs": {
      "images": 30,
      "videos": 10,
      "audios": 10,
      "total": 50
    }
  }),
  "happywan": Object.freeze({
    "id": "happywan",
    "name": "HappyWan（麦亿）",
    "officialName": "happywan",
    "docsUrl": "https://api.maiyiapi.com/docs?model=happywan&endpoint=video",
    "checkedAt": "2026-12-27",
    "endpoint": "/v1/videos/generations",
    "statusEndpoint": "/v1/videos/{task_id}",
    "durationField": "seconds",
    "defaultDuration": 4,
    "minDuration": 4,
    "maxDuration": 30,
    "advertisedDurations": [
      5,
      8,
      10,
      15,
      30
    ],
    "defaultResolution": "480p",
    "resolutions": [
      "480p",
      "720p",
      "1080p"
    ],
    "defaultRatio": "16:9",
    "ratios": [
      "1:1",
      "3:4",
      "4:3",
      "9:16",
      "16:9",
      "21:9",
      "adaptive"
    ],
    "supportsGenerateAudio": true,
    "supportsWatermark": true,
    "supportsFirstFrame": false,
    "supportsLastFrame": false,
    "frameRatioRule": "none",
    "frameReferenceExclusive": true,
    "maxRefs": {
      "images": 50,
      "videos": 10,
      "audios": 10,
      "total": 70
    },
    "billingNote": "参考视频时长同价计入总秒数"
  }),
  "magi-2": Object.freeze({
    "id": "magi-2",
    "name": "MAGI-2（麦亿）",
    "officialName": "MAGI-2",
    "docsUrl": "https://api.maiyiapi.com/docs?model=magi-2&endpoint=video",
    "checkedAt": "2026-12-27",
    "endpoint": "/v1/videos/generations",
    "statusEndpoint": "/v1/videos/{task_id}",
    "durationField": "seconds",
    "defaultDuration": 4,
    "minDuration": 4,
    "maxDuration": 30,
    "advertisedDurations": [
      5,
      8,
      10,
      15,
      30
    ],
    "defaultResolution": "1080p",
    "resolutions": [
      "1080p"
    ],
    "defaultRatio": "16:9",
    "ratios": [
      "16:9",
      "9:16",
      "1:1"
    ],
    "supportsGenerateAudio": false,
    "supportsWatermark": true,
    "supportsFirstFrame": false,
    "supportsLastFrame": false,
    "frameRatioRule": "none",
    "frameReferenceExclusive": true,
    "maxRefs": {
      "images": 10,
      "videos": 5,
      "audios": 5,
      "total": 20
    },
    "billingNote": "不计参考视频时长"
  }),
  "doubao-seedance-2-5-flash": Object.freeze({
    "id": "doubao-seedance-2-5-flash",
    "name": "Doubao Seedance 2.5 Flash（麦亿）",
    "officialName": "Doubao Seedance 2.5 Flash",
    "docsUrl": "https://api.maiyiapi.com/docs?model=doubao-seedance-2-5-flash&endpoint=video",
    "checkedAt": "2026-12-27",
    "endpoint": "/v1/videos/generations",
    "statusEndpoint": "/v1/videos/{task_id}",
    "durationField": "seconds",
    "defaultDuration": 4,
    "minDuration": 4,
    "maxDuration": 30,
    "advertisedDurations": [
      5,
      8,
      10,
      15,
      30
    ],
    "defaultResolution": "480p",
    "resolutions": [
      "480p",
      "720p"
    ],
    "defaultRatio": "16:9",
    "ratios": [
      "1:1",
      "3:4",
      "4:3",
      "9:16",
      "16:9",
      "21:9",
      "adaptive"
    ],
    "supportsGenerateAudio": true,
    "supportsWatermark": true,
    "supportsFirstFrame": true,
    "supportsLastFrame": true,
    "frameRatioRule": "none",
    "frameReferenceExclusive": false,
    "maxRefs": {
      "images": 30,
      "videos": 10,
      "audios": 10,
      "total": 50
    }
  }),
  "dreamina-seedance-2-0": Object.freeze({
    "id": "dreamina-seedance-2-0",
    "name": "Dreamina Seedance 2.0（麦亿）",
    "officialName": "Dreamina seedance 2.0",
    "docsUrl": "https://api.maiyiapi.com/docs?model=dreamina-seedance-2-0&endpoint=video",
    "checkedAt": "2026-12-27",
    "endpoint": "/v1/videos/generations",
    "statusEndpoint": "/v1/videos/{task_id}",
    "durationField": "seconds",
    "defaultDuration": 4,
    "minDuration": 4,
    "maxDuration": 15,
    "advertisedDurations": [
      5,
      8,
      10,
      15
    ],
    "defaultResolution": "480p",
    "resolutions": [
      "480p",
      "720p",
      "1080p"
    ],
    "defaultRatio": "16:9",
    "ratios": [
      "1:1",
      "3:4",
      "4:3",
      "9:16",
      "16:9",
      "21:9",
      "adaptive"
    ],
    "supportsGenerateAudio": true,
    "supportsWatermark": true,
    "supportsFirstFrame": true,
    "supportsLastFrame": true,
    "frameRatioRule": "none",
    "frameReferenceExclusive": true,
    "maxRefs": {
      "images": 9,
      "videos": 3,
      "audios": 3,
      "total": 15
    }
  }),
  "happywan-Prime": Object.freeze({
    "id": "happywan-Prime",
    "name": "HappyWan Prime（麦亿）",
    "officialName": "happywan-Prime",
    "docsUrl": "https://api.maiyiapi.com/docs?model=happywan-Prime&endpoint=video",
    "checkedAt": "2026-12-27",
    "endpoint": "/v1/videos/generations",
    "statusEndpoint": "/v1/videos/{task_id}",
    "durationField": "seconds",
    "defaultDuration": 4,
    "minDuration": 4,
    "maxDuration": 30,
    "advertisedDurations": [
      5,
      8,
      10,
      15,
      30
    ],
    "defaultResolution": "480p",
    "resolutions": [
      "480p",
      "720p",
      "1080p"
    ],
    "defaultRatio": "16:9",
    "ratios": [
      "1:1",
      "3:4",
      "4:3",
      "9:16",
      "16:9",
      "21:9",
      "adaptive"
    ],
    "supportsGenerateAudio": true,
    "supportsWatermark": true,
    "supportsFirstFrame": false,
    "supportsLastFrame": false,
    "frameRatioRule": "none",
    "frameReferenceExclusive": true,
    "maxRefs": {
      "images": 50,
      "videos": 10,
      "audios": 10,
      "total": 70
    },
    "billingNote": "参考视频输入按输出价6折另行计费"
  }),
  "sd-2.0": Object.freeze({
    "id": "sd-2.0",
    "name": "SD 2.0（麦亿）",
    "officialName": "sd 2.0",
    "docsUrl": "https://api.maiyiapi.com/docs?model=sd-2.0&endpoint=video",
    "checkedAt": "2026-12-27",
    "endpoint": "/v1/videos/generations",
    "statusEndpoint": "/v1/videos/{task_id}",
    "durationField": "seconds",
    "defaultDuration": 4,
    "minDuration": 4,
    "maxDuration": 15,
    "advertisedDurations": [
      5,
      8,
      10,
      15
    ],
    "defaultResolution": "480p",
    "resolutions": [
      "480p",
      "720p",
      "1080p"
    ],
    "defaultRatio": "16:9",
    "ratios": [
      "1:1",
      "3:4",
      "4:3",
      "9:16",
      "16:9",
      "21:9",
      "adaptive"
    ],
    "supportsGenerateAudio": true,
    "supportsWatermark": true,
    "supportsFirstFrame": false,
    "supportsLastFrame": false,
    "frameRatioRule": "none",
    "frameReferenceExclusive": true,
    "maxRefs": {
      "images": 9,
      "videos": 3,
      "audios": 3,
      "total": 15
    },
    "billingNote": "参考视频时长同价计入总秒数"
  }),
  "sd-2.0-fast": Object.freeze({
    "id": "sd-2.0-fast",
    "name": "SD 2.0 Fast（麦亿）",
    "officialName": "sd 2.0 fast",
    "docsUrl": "https://api.maiyiapi.com/docs?model=sd-2.0-fast&endpoint=video",
    "checkedAt": "2026-12-27",
    "endpoint": "/v1/videos/generations",
    "statusEndpoint": "/v1/videos/{task_id}",
    "durationField": "seconds",
    "defaultDuration": 4,
    "minDuration": 4,
    "maxDuration": 15,
    "advertisedDurations": [
      5,
      8,
      10,
      15
    ],
    "defaultResolution": "480p",
    "resolutions": [
      "480p",
      "720p"
    ],
    "defaultRatio": "16:9",
    "ratios": [
      "1:1",
      "3:4",
      "4:3",
      "9:16",
      "16:9",
      "21:9",
      "adaptive"
    ],
    "supportsGenerateAudio": true,
    "supportsWatermark": true,
    "supportsFirstFrame": true,
    "supportsLastFrame": true,
    "frameRatioRule": "none",
    "frameReferenceExclusive": true,
    "maxRefs": {
      "images": 9,
      "videos": 3,
      "audios": 3,
      "total": 15
    },
    "billingNote": "参考视频时长同价计入总秒数"
  }),
  "sd-2.0-mini": Object.freeze({
    "id": "sd-2.0-mini",
    "name": "SD 2.0 Mini（麦亿）",
    "officialName": "sd 2.0 mini",
    "docsUrl": "https://api.maiyiapi.com/docs?model=sd-2.0-mini&endpoint=video",
    "checkedAt": "2026-12-27",
    "endpoint": "/v1/videos/generations",
    "statusEndpoint": "/v1/videos/{task_id}",
    "durationField": "seconds",
    "defaultDuration": 4,
    "minDuration": 4,
    "maxDuration": 15,
    "advertisedDurations": [
      5,
      8,
      10,
      15
    ],
    "defaultResolution": "480p",
    "resolutions": [
      "480p",
      "720p"
    ],
    "defaultRatio": "16:9",
    "ratios": [
      "1:1",
      "3:4",
      "4:3",
      "9:16",
      "16:9",
      "21:9",
      "adaptive"
    ],
    "supportsGenerateAudio": true,
    "supportsWatermark": true,
    "supportsFirstFrame": true,
    "supportsLastFrame": true,
    "frameRatioRule": "none",
    "frameReferenceExclusive": true,
    "maxRefs": {
      "images": 9,
      "videos": 3,
      "audios": 3,
      "total": 15
    },
    "billingNote": "参考视频时长同价计入总秒数"
  }),
  "sd-2.5": Object.freeze({
    "id": "sd-2.5",
    "name": "SD 2.5（麦亿）",
    "officialName": "sd 2.5",
    "docsUrl": "https://api.maiyiapi.com/docs?model=sd-2.5&endpoint=video",
    "checkedAt": "2026-12-27",
    "endpoint": "/v1/videos/generations",
    "statusEndpoint": "/v1/videos/{task_id}",
    "durationField": "seconds",
    "defaultDuration": 4,
    "minDuration": 4,
    "maxDuration": 30,
    "advertisedDurations": [
      5,
      8,
      10,
      15,
      30
    ],
    "defaultResolution": "480p",
    "resolutions": [
      "480p",
      "720p",
      "1080p"
    ],
    "defaultRatio": "16:9",
    "ratios": [
      "1:1",
      "3:4",
      "4:3",
      "9:16",
      "16:9",
      "21:9",
      "adaptive"
    ],
    "supportsGenerateAudio": true,
    "supportsWatermark": true,
    "supportsFirstFrame": false,
    "supportsLastFrame": false,
    "frameRatioRule": "none",
    "frameReferenceExclusive": false,
    "maxRefs": {
      "images": 30,
      "videos": 10,
      "audios": 10,
      "total": 50
    },
    "billingNote": "参考视频时长同价计入总秒数"
  }),
  "doubao-seedance-2-5": Object.freeze({
    "id": "doubao-seedance-2-5",
    "name": "Doubao Seedance 2.5（麦亿）",
    "officialName": "Doubao seedance 2.5",
    "docsUrl": "https://api.maiyiapi.com/docs?model=doubao-seedance-2-5&endpoint=video",
    "checkedAt": "2026-12-27",
    "endpoint": "/v1/videos/generations",
    "statusEndpoint": "/v1/videos/{task_id}",
    "durationField": "seconds",
    "defaultDuration": 4,
    "minDuration": 4,
    "maxDuration": 30,
    "advertisedDurations": [
      5,
      8,
      10,
      15,
      30
    ],
    "defaultResolution": "480p",
    "resolutions": [
      "480p",
      "720p",
      "1080p"
    ],
    "defaultRatio": "16:9",
    "ratios": [
      "1:1",
      "3:4",
      "4:3",
      "9:16",
      "16:9",
      "21:9",
      "adaptive"
    ],
    "supportsGenerateAudio": true,
    "supportsWatermark": true,
    "supportsFirstFrame": true,
    "supportsLastFrame": true,
    "frameRatioRule": "none",
    "frameReferenceExclusive": false,
    "maxRefs": {
      "images": 30,
      "videos": 10,
      "audios": 10,
      "total": 50
    }
  }),
  "doubao-seedance-2-0": Object.freeze({
    "id": "doubao-seedance-2-0",
    "name": "Doubao Seedance 2.0（麦亿）",
    "officialName": "Doubao seedance 2.0",
    "docsUrl": "https://api.maiyiapi.com/docs?model=doubao-seedance-2-0&endpoint=video",
    "checkedAt": "2026-12-27",
    "endpoint": "/v1/videos/generations",
    "statusEndpoint": "/v1/videos/{task_id}",
    "durationField": "seconds",
    "defaultDuration": 4,
    "minDuration": 4,
    "maxDuration": 15,
    "advertisedDurations": [
      5,
      8,
      10,
      15
    ],
    "defaultResolution": "480p",
    "resolutions": [
      "480p",
      "720p",
      "1080p",
      "4k"
    ],
    "defaultRatio": "16:9",
    "ratios": [
      "1:1",
      "3:4",
      "4:3",
      "9:16",
      "16:9",
      "21:9",
      "adaptive"
    ],
    "supportsGenerateAudio": true,
    "supportsWatermark": true,
    "supportsFirstFrame": true,
    "supportsLastFrame": true,
    "frameRatioRule": "none",
    "frameReferenceExclusive": true,
    "maxRefs": {
      "images": 9,
      "videos": 3,
      "audios": 3,
      "total": 15
    }
  }),
  "minimax-h3": Object.freeze({
    "id": "minimax-h3",
    "name": "MiniMax H3（麦亿）",
    "officialName": "MiniMax H3",
    "docsUrl": "https://api.maiyiapi.com/docs?model=minimax-h3&endpoint=video",
    "checkedAt": "2026-12-27",
    "endpoint": "/v1/videos/generations",
    "statusEndpoint": "/v1/videos/{task_id}",
    "durationField": "seconds",
    "defaultDuration": 4,
    "minDuration": 4,
    "maxDuration": 15,
    "advertisedDurations": [
      5,
      8,
      10,
      15
    ],
    "defaultResolution": "768p",
    "resolutions": [
      "480p",
      "768p",
      "1080p",
      "2k"
    ],
    "defaultRatio": "16:9",
    "ratios": [
      "16:9",
      "9:16",
      "1:1"
    ],
    "supportsGenerateAudio": false,
    "supportsWatermark": true,
    "supportsFirstFrame": true,
    "supportsLastFrame": true,
    "frameRatioRule": "none",
    "frameReferenceExclusive": true,
    "maxRefs": {
      "images": 9,
      "videos": 0,
      "audios": 3,
      "total": 12
    },
    "billingNote": "不计参考视频时长"
  }),
  "wan3.0-video": Object.freeze({
    "id": "wan3.0-video",
    "name": "Wan 3.0 Video（麦亿）",
    "officialName": "Wan 3.0 Video",
    "docsUrl": "https://api.maiyiapi.com/docs?model=wan3.0-video&endpoint=video",
    "checkedAt": "2026-12-27",
    "endpoint": "/v1/videos/generations",
    "statusEndpoint": "/v1/videos/{task_id}",
    "durationField": "seconds",
    "defaultDuration": 4,
    "minDuration": 4,
    "maxDuration": 30,
    "advertisedDurations": [
      5,
      8,
      10,
      15,
      30
    ],
    "defaultResolution": "480p",
    "resolutions": [
      "480p",
      "720p",
      "1080p"
    ],
    "defaultRatio": "16:9",
    "ratios": [
      "1:1",
      "3:4",
      "4:3",
      "9:16",
      "16:9",
      "21:9",
      "adaptive"
    ],
    "supportsGenerateAudio": true,
    "supportsWatermark": true,
    "supportsFirstFrame": true,
    "supportsLastFrame": true,
    "frameRatioRule": "none",
    "frameReferenceExclusive": true,
    "maxRefs": {
      "images": 10,
      "videos": 5,
      "audios": 5,
      "total": 20
    },
    "billingNote": "参考视频时长同价计入总秒数"
  }),
})

export const MAIYI_VIDEO_IDS = Object.freeze(Object.keys(MAIYI_VIDEO_MODELS))
