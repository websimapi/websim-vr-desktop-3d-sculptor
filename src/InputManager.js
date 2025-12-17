import * as THREE from 'three';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';
import { XRHandModelFactory } from 'three/addons/webxr/XRHandModelFactory.js';

export class InputManager {
    constructor(scene, renderer, camera, container) {
        this.scene = scene;
        this.renderer = renderer;
        this.camera = camera;
        this.container = container;
        
        this.raycaster = new THREE.Raycaster();
        this.mouse = new THREE.Vector2();
        this.isMouseDown = false;
        
        // Inputs
        this.activeInput = {
            type: 'none', // 'mouse', 'controller', 'hand'
            position: new THREE.Vector3(),
            direction: new THREE.Vector3(),
            isActive: false
        };
        
        this.controllers = [];
        this.controllerGrips = [];
        this.hands = [];
        
        this._initMouse();
        this._initVR();
    }
    
    _initMouse() {
        this.container.addEventListener('mousemove', (e) => {
            // Calculate mouse position in normalized device coordinates
            const rect = this.container.getBoundingClientRect();
            this.mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
            this.mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        });

        this.container.addEventListener('mousedown', (e) => {
            if (e.button === 0) this.isMouseDown = true; // Left click only
        });
        
        this.container.addEventListener('mouseup', () => {
            this.isMouseDown = false;
        });
        
        // Touch support for mobile non-VR
        this.container.addEventListener('touchstart', (e) => {
            this.isMouseDown = true;
            const touch = e.touches[0];
            const rect = this.container.getBoundingClientRect();
            this.mouse.x = ((touch.clientX - rect.left) / rect.width) * 2 - 1;
            this.mouse.y = -((touch.clientY - rect.top) / rect.height) * 2 + 1;
        }, { passive: false });
        
        this.container.addEventListener('touchend', () => {
            this.isMouseDown = false;
        });
        
        this.container.addEventListener('touchmove', (e) => {
            const touch = e.touches[0];
            const rect = this.container.getBoundingClientRect();
            this.mouse.x = ((touch.clientX - rect.left) / rect.width) * 2 - 1;
            this.mouse.y = -((touch.clientY - rect.top) / rect.height) * 2 + 1;
            // Prevent scrolling
            e.preventDefault(); 
        }, { passive: false });
    }
    
    _initVR() {
        const controllerModelFactory = new XRControllerModelFactory();
        const handModelFactory = new XRHandModelFactory();

        // Setup controllers (0 and 1)
        for (let i = 0; i < 2; i++) {
            // Ray space (pointer)
            const controller = this.renderer.xr.getController(i);
            controller.userData.isSelecting = false;
            
            controller.addEventListener('selectstart', () => { controller.userData.isSelecting = true; });
            controller.addEventListener('selectend', () => { controller.userData.isSelecting = false; });
            
            this.scene.add(controller);
            this.controllers.push(controller);

            // Grip space (visual model)
            const grip = this.renderer.xr.getControllerGrip(i);
            grip.add(controllerModelFactory.createControllerModel(grip));
            this.scene.add(grip);
            this.controllerGrips.push(grip);
            
            // Hand tracking
            const hand = this.renderer.xr.getHand(i);
            hand.add(handModelFactory.createHandModel(hand));
            this.scene.add(hand);
            this.hands.push(hand);
        }
    }
    
    getIntersection(mesh) {
        // Returns { point, normal, active } or null
        
        // 1. Check VR Controllers
        if (this.renderer.xr.isPresenting) {
            // Prioritize hands if available?
            // For now, let's look at controllers being active (trigger pressed)
            // or just pointing.
            
            for (let controller of this.controllers) {
                // Determine direction
                const tempMatrix = new THREE.Matrix4();
                tempMatrix.extractRotation(controller.matrixWorld);
                
                const rayOrigin = new THREE.Vector3().setFromMatrixPosition(controller.matrixWorld);
                const rayDirection = new THREE.Vector3(0, 0, -1).applyMatrix4(tempMatrix).normalize();
                
                this.raycaster.set(rayOrigin, rayDirection);
                
                // Visual helper for ray (optional, skipping for brevity)
                
                const intersects = this.raycaster.intersectObject(mesh);
                if (intersects.length > 0) {
                    return {
                        point: intersects[0].point,
                        normal: intersects[0].face.normal, // Note: this is local normal usually unless transformed, but Three Raycaster returns world geometry? Actually face.normal is local.
                        // Actually Raycaster.intersectObject returns face.normal which needs transformation to world
                        // But for simplicity in SculptEngine we converted hitPoint to local, so maybe we want local normal?
                        // Let's pass the intersection face normal directly.
                        
                        isPressed: controller.userData.isSelecting,
                        source: 'vr'
                    };
                }
            }
        } else {
            // 2. Desktop Mouse
            this.raycaster.setFromCamera(this.mouse, this.camera);
            const intersects = this.raycaster.intersectObject(mesh);
            
            if (intersects.length > 0) {
                return {
                    point: intersects[0].point,
                    normal: intersects[0].face.normal,
                    isPressed: this.isMouseDown,
                    source: 'mouse'
                };
            }
        }
        
        return null;
    }
}

